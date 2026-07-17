"""
Main Orchestrator - Site-wide monitoring using LangGraph workflow
"""
import sys
import os
from datetime import datetime
from typing import Any, Optional
from services.water_state import WATER_STATE
from models.demand_forecast.predict import forecast_water_demand

parent_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, parent_dir)

from agents.langgraph_workflow import run_langgraph_workflow
from agents.observability import trace_water_run, agent_span
from typing import List, Dict
from agents.forecast_agent import run_forecast_agent
from services.technician_service import get_available_pump_technicians
from models.predictive_maintenance.predict import (
    predict_failure_risk,
    live_telemetry_risk_score,
    _score_to_risk_level,
)
from services.asset_service import (
    _float_or_none,
    derive_level_state,
    format_pump_status_for_building,
    pump_insight_status,
    _pump_severity_sort_key,
)

CONFIG = {
    "tank_low": 50,
    "tank_critical": 20,
    "vibration_high": 10,
    "temperature_high": 70,
    "pressure_low": 30,
}


_PUMP_ID_TO_MODEL = {
    "P001": "PUMP_BLD_001_01",
    "P002": "PUMP_BLD_001_02",
    "C001": "PUMP_BLD_002_01",
    "P003": "PUMP_BLD_002_02",
}

_PUMP_TO_TANK = {
    "P001": "T001",
    "P002": "T002",
    "P003": "T003",
    "C001": "T004",
}

_TANK_TYPE_LABEL = {
    "PW": "Purified Water",
    "WFI": "WFI",
    "SOLVENT": "Solvent",
    "NITROGEN": "Nitrogen",
    "AIR": "Process Air",
}

_DEMO_LANGGRAPH_DISABLED: Dict[str, str] = {
    "status": "disabled",
    "reason": "LangGraph disabled for demo consistency",
}


def _map_pump_id_to_model_id(pump_id: str) -> str:
    """
    Map simulator pump IDs to model-compatible IDs.
    Ensures predictive model receives valid asset IDs.
    """
    return _PUMP_ID_TO_MODEL.get(pump_id, pump_id)


def _is_pump_id_mapped(pump_id: str) -> bool:
    return str(pump_id) in _PUMP_ID_TO_MODEL


_RISK_TIERS = ["LOW", "MEDIUM", "HIGH", "CRITICAL"]


def bump_risk(level: str) -> str:
    order = _RISK_TIERS
    upper = str(level).upper()
    if upper in order:
        idx = min(len(order) - 1, order.index(upper) + 1)
        return order[idx]
    return level


def _risk_tier_rank(level: str) -> int:
    upper = str(level).upper()
    if upper in _RISK_TIERS:
        return _RISK_TIERS.index(upper)
    return -1


def _max_risk_level(a: str, b: str) -> str:
    ra, rb = _risk_tier_rank(a), _risk_tier_rank(b)
    if ra < 0 and rb < 0:
        return a
    if ra < 0:
        return b
    if rb < 0:
        return a
    return a if ra >= rb else b


def _telemetry_risk_level(vib: float | None, temp: float | None) -> str | None:
    if vib is None or temp is None:
        return None
    if vib > 11 or temp > 80:
        return "CRITICAL"
    if vib > 8 or temp > 65:
        return "HIGH"
    return None


def _normalize_maintenance_signals(
    signals: List[Any],
    risk_level: str,
    vib: float | None,
    temp: float | None,
) -> List[Any]:
    out = list(signals or [])
    upper = str(risk_level).upper()
    if upper not in ("HIGH", "CRITICAL"):
        return out
    if any("within normal range" in str(s).lower() for s in out):
        return ["⚠️ Risk elevated based on predictive model and system conditions"]
    if vib is not None and temp is not None:
        out.append(f"Live telemetry: vibration={vib} mm/s, temperature={temp} C")
    return out


def _blend_maintenance_with_live(
    risk_level: str,
    risk_score: float | None,
    signals: List[Any],
    vib: float | None,
    temp: float | None,
    health: float | None = None,
) -> tuple[str, float | None, str, str, List[Any]]:
    """Blend ML/historical risk with live MQTT telemetry, favoring live sensor signal."""
    model_level = str(risk_level or "LOW").upper()
    model_score = float(risk_score) if risk_score is not None else 0.0
    out_signals = list(signals or [])

    if vib is None or temp is None:
        return model_level, risk_score, model_level, "LOW", out_signals

    live_score = live_telemetry_risk_score(vib, temp, health)
    live_level = _score_to_risk_level(live_score)
    # Prefer live telemetry while still retaining model baseline influence.
    blended_score = min(1.0, live_score * 0.75 + model_score * 0.25)
    blended_level = _score_to_risk_level(blended_score)

    if live_score >= 0.3:
        out_signals.append(
            f"Live telemetry risk {live_score:.2f} ({live_level}); "
            f"model baseline {model_score:.2f} ({model_level})"
        )
    elif not out_signals:
        out_signals.append("Operating within normal live conditions")

    return (
        blended_level,
        round(blended_score, 3),
        model_level,
        live_level,
        out_signals,
    )


def _rotate_candidates(candidates: List[Dict[str, Any]], seed: int) -> List[Dict[str, Any]]:
    if not candidates:
        return []
    start = seed % len(candidates)
    return candidates[start:] + candidates[:start]


def _build_multi_technician_assignments(
    stressed_pumps: List[str],
    *,
    langgraph_result: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Assign one technician per stressed equipment where possible."""
    if not stressed_pumps:
        return []

    candidates = get_available_pump_technicians()
    if not candidates:
        pick = _pick_technician_assignment(langgraph_result)
        return [
            {
                "technician_id": str(pick.get("technician_id") or ""),
                "technician_name": str(pick.get("technician_name") or "Assigned technician"),
                "pump_id": str(pid),
                "task_type": "Inspect Equipment",
                "status": str(pick.get("status") or "assigned"),
                "source": str(pick.get("source") or "fallback"),
            }
            for pid in stressed_pumps
        ]

    offset_seed = datetime.utcnow().hour * 60 + datetime.utcnow().minute
    ordered = _rotate_candidates(candidates, offset_seed)
    assignments: List[Dict[str, Any]] = []
    for idx, pid in enumerate(stressed_pumps):
        tech = ordered[idx % len(ordered)]
        assignments.append(
            {
                "technician_id": str(tech.get("technician_id") or ""),
                "technician_name": str(tech.get("name") or "Assigned technician"),
                "pump_id": str(pid),
                "task_type": "Inspect Equipment",
                "status": "assigned",
                "source": "technician_service",
            }
        )
    return assignments


def _apply_live_maintenance_risk(
    *,
    risk_level: str,
    pump: Dict[str, Any],
    tanks: List[Dict[str, Any]],
) -> str:
    merged = str(risk_level).upper()

    vib = _float_or_none(pump.get("vibration_mm_s"))
    temp = _float_or_none(pump.get("temperature_celsius"))
    live_risk = _telemetry_risk_level(vib, temp)
    if live_risk:
        merged = _max_risk_level(merged, live_risk)

    pump_tank_id = pump.get("tank_id")
    if pump_tank_id:
        for tank in tanks:
            if tank.get("tank_id") != pump_tank_id:
                continue
            tank_level = _float_or_none(tank.get("level_percentage"))
            if tank_level is not None and tank_level < CONFIG["tank_low"]:
                tier_base = merged if merged in _RISK_TIERS else "LOW"
                merged = bump_risk(tier_base)
            break

    return _cap_pump_risk_for_healthy_supply(merged, pump, tanks)


def _cap_pump_risk_for_healthy_supply(
    risk_level: str,
    pump: Dict[str, Any],
    tanks: List[Dict[str, Any]],
) -> str:
    """Keep pumps on healthy storage in LOW when live telemetry is nominal."""
    pump_tank_id = pump.get("tank_id")
    if not pump_tank_id:
        return risk_level

    tank_level = None
    for tank in tanks:
        if str(tank.get("tank_id")) == str(pump_tank_id):
            tank_level = _float_or_none(tank.get("level_percentage"))
            break

    if tank_level is None or tank_level <= CONFIG["tank_low"]:
        return risk_level

    vib = _float_or_none(pump.get("vibration_mm_s")) or 0.0
    temp = _float_or_none(pump.get("temperature_celsius")) or 0.0
    health = _float_or_none(pump.get("health"))
    live_status = str(pump.get("status") or "").lower()

    if (
        vib < 6.0
        and temp < 58.0
        and (health is None or health >= 0.85)
        and live_status not in ("critical", "warning")
    ):
        return "LOW"

    return risk_level


def _site_technician_assignment(
    *,
    multi_tank_insights: List[Dict[str, Any]],
    multi_maintenance: List[Dict[str, Any]],
    langgraph_result: Dict[str, Any],
    technician_assignments: List[Dict[str, Any]] | None = None,
) -> Dict[str, Any] | None:
    """Site dispatch summary for active storage/equipment alerts."""
    stressed_tanks = [
        str(t.get("tank_id"))
        for t in multi_tank_insights
        if str(t.get("level_state", "")).upper() in ("LOW", "CRITICAL")
    ]
    stressed_pumps = [
        str(m.get("pump_id"))
        for m in multi_maintenance
        if str(m.get("risk_level", "LOW")).upper() in ("HIGH", "CRITICAL")
    ]
    if not stressed_tanks and not stressed_pumps:
        return None

    tech = (
        (technician_assignments or [None])[0]
        or _pick_technician_assignment(langgraph_result)
    )
    focus_pump = stressed_pumps[0] if stressed_pumps else None
    return {
        "technician_id": str(tech.get("technician_id") or ""),
        "technician_name": str(tech.get("technician_name") or "Assigned technician"),
        "task_type": "Site response",
        "asset_id": focus_pump or (stressed_tanks[0] if stressed_tanks else ""),
        "status": tech.get("status", "assigned"),
        "source": tech.get("source"),
        "scope": "site",
        "affected_tanks": stressed_tanks,
        "affected_pumps": stressed_pumps,
        "technician_assignments": technician_assignments or [],
    }


# Site configuration
SITES = {
    "SITE_001": {
        "name": "Pharma Manufacturing Plant",
        "pumps": [
            "PUMP_BLD_001_01",
            "PUMP_BLD_001_02",
            "PUMP_BLD_002_01",
            "PUMP_BLD_002_02"
        ]
    }
}


def _get_langgraph_analysis(pump_id: str, tank_pct: float) -> Dict[str, Any]:
    """Safely run LangGraph and return normalized analysis payload."""
    try:
        with agent_span(
            "maintenance-agent",
            input_data={"pump_id": pump_id, "tank_pct": tank_pct},
        ):
            result = run_langgraph_workflow(pump_id=pump_id, tank_pct=tank_pct)

        risk_score = result.get("risk_score", 0.0)
        risk_level = result.get("risk_level", "UNKNOWN")
        reasoning = result.get("reasoning", "Tank analysis performed")

        return {
            "status": "real",
            "supervisor_analysis": reasoning,
            "maintenance_risk_score": float(risk_score) if risk_score else 0.0,
            "maintenance_risk_level": risk_level,
            "maintenance_current_metrics": result.get("current_metrics", {}),
            "maintenance_failure_signals": result.get("failure_signals", []),
            "routing_assignments": result.get("assignments", []),
            "messages": [
                msg.content if hasattr(msg, "content") else str(msg)
                for msg in result.get("messages", [])
            ],
        }
    except Exception as e:
        print(f"⚠️  LangGraph workflow failed: {e}")
        # Keep failure deterministic and data-driven. Downstream maintenance
        # inference will be derived from real telemetry in _build_maintenance_output.
        return {
            "status": "error",
            "supervisor_analysis": "",
            "maintenance_risk_score": 0.0,
            "maintenance_risk_level": "UNKNOWN",
            "maintenance_current_metrics": {},
            "maintenance_failure_signals": [],
            "routing_assignments": [],
            "error": str(e),
        }


def _build_maintenance_output(
    pump_status: Dict[str, Any],
    langgraph_result: Dict[str, Any],
) -> Dict[str, Any]:
    """Create structured maintenance output with real telemetry values."""
    telemetry = pump_status.get("telemetry", {}) if isinstance(pump_status, dict) else {}
    telemetry_signals = pump_status.get("signals", {}) if isinstance(pump_status, dict) else {}

    normalized_signals = {
        "vibration": float(telemetry.get("vibration_mm_s", 0.0)),
        "temperature": float(telemetry.get("temperature_celsius", 0.0)),
        "pressure": float(telemetry.get("pressure_psi", 0.0)),
        "current": float(telemetry.get("current_amps", 0.0)),
        "flow": float(telemetry.get("flow_rate_lpm", 0.0)),
        "high_vibration": bool(telemetry_signals.get("high_vibration", False)),
        "high_temperature": bool(telemetry_signals.get("high_temperature", False)),
        "low_pressure": bool(telemetry_signals.get("low_pressure", False)),
        "low_flow": bool(telemetry_signals.get("low_flow", False)),
    }

    # Deterministic telemetry risk fallback so core decisions never depend on LLM availability.
    signal_score = 0
    if normalized_signals["high_vibration"]:
        signal_score += 2
    if normalized_signals["high_temperature"]:
        signal_score += 2
    if normalized_signals["low_pressure"]:
        signal_score += 1
    if normalized_signals["low_flow"]:
        signal_score += 1

    deterministic_risk = min(1.0, signal_score / 6.0)
    if signal_score >= 5:
        deterministic_level = "CRITICAL"
    elif signal_score >= 3:
        deterministic_level = "HIGH"
    elif signal_score >= 1:
        deterministic_level = "MEDIUM"
    else:
        deterministic_level = "LOW"

    langgraph_risk = float(langgraph_result.get("maintenance_risk_score", 0.0))
    langgraph_level = str(langgraph_result.get("maintenance_risk_level", "UNKNOWN")).upper()

    if langgraph_level in {"LOW", "MEDIUM", "HIGH", "CRITICAL"} and langgraph_risk > 0.0:
        risk_score = max(langgraph_risk, deterministic_risk)
        # Preserve severity if deterministic inference indicates higher urgency.
        level_order = {"LOW": 1, "MEDIUM": 2, "HIGH": 3, "CRITICAL": 4}
        risk_level = (
            deterministic_level
            if level_order[deterministic_level] > level_order.get(langgraph_level, 0)
            else langgraph_level
        )
    else:
        risk_score = deterministic_risk
        risk_level = deterministic_level

    reasoning = langgraph_result.get("supervisor_analysis")
    if not reasoning:
        reasoning = (
            "Telemetry-driven assessment: "
            f"vibration={normalized_signals['vibration']:.2f} mm/s, "
            f"temperature={normalized_signals['temperature']:.1f} C, "
            f"pressure={normalized_signals['pressure']:.1f} psi, "
            f"flow={normalized_signals['flow']:.1f} LPM."
        )

    return {
        "risk_score": risk_score,
        "risk_level": risk_level,
        "signals": normalized_signals,
        "reasoning": reasoning,
    }


def _supervisor_agent_plan(
    system_state: Dict[str, Any],
    mode: str,
    pumps: List[Dict[str, Any]] | None = None,
    tanks: List[Dict[str, Any]] | None = None,
) -> Dict[str, Any]:
    """
    Supervisor decides which domain agents to trigger.
    """
    tank = system_state.get("tank_status", {})
    pump = system_state.get("pump_status", {})
    tank_pct = float(tank.get("level_percentage", 0.0))
    pump_signals = pump.get("signals", {}) if isinstance(pump, dict) else {}
    abnormal_pump = any(
        [
            bool(pump_signals.get("high_vibration")),
            bool(pump_signals.get("high_temperature")),
            bool(pump_signals.get("low_pressure")),
            bool(pump_signals.get("low_flow")),
        ]
    )

    any_tank_low = tank_pct < CONFIG["tank_low"]
    for t in tanks or []:
        lvl = _float_or_none(t.get("level_percentage"))
        if lvl is not None and lvl < CONFIG["tank_low"]:
            any_tank_low = True
            break

    any_pump_stressed = False
    for p in pumps or []:
        vib = _float_or_none(p.get("vibration_mm_s"))
        temp = _float_or_none(p.get("temperature_celsius"))
        health = _float_or_none(p.get("health"))
        if health is not None and health < 0.75:
            any_pump_stressed = True
        if _telemetry_risk_level(vib, temp):
            any_pump_stressed = True

    run_maintenance = abnormal_pump or any_tank_low or any_pump_stressed

    return {
        "run_forecast_agent": True,
        "run_maintenance_agent": run_maintenance,
        "abnormal_pump_detected": abnormal_pump,
        "tank_low_or_worse": any_tank_low,
    }


def _pick_technician_assignment(langgraph_result: Dict[str, Any]) -> Dict[str, Any]:
    """Resolve technician from LangGraph routing or technicians.csv (lowest load)."""
    assignments = langgraph_result.get("routing_assignments", []) or []

    if assignments and isinstance(assignments[0], dict):
        a = assignments[0]
        return {
            "technician_id": str(a.get("technician_id") or ""),
            "technician_name": str(
                a.get("technician_name") or a.get("name") or "Assigned technician"
            ),
            "source": "langgraph",
            "status": str(a.get("status") or "assigned"),
        }

    candidates = get_available_pump_technicians()
    if candidates:
        best = candidates[0]
        return {
            "technician_id": str(best.get("technician_id") or ""),
            "technician_name": str(best.get("name") or "Assigned technician"),
            "source": "technician_service",
            "skills": best.get("skills") or [],
            "current_load": best.get("current_load"),
            "status": "assigned",
        }

    return {
        "technician_id": "",
        "technician_name": "Unassigned",
        "source": "none",
        "status": "pending",
    }


def _pick_technician_name(langgraph_result: Dict[str, Any]) -> str:
    return str(_pick_technician_assignment(langgraph_result).get("technician_name", "Unassigned"))


def _forecast_predicted_level(tank_pct: float, demand_level: str, forecast_total: float | None) -> float:
    """Simple 24h level projection for UI (predictive demo)."""
    pct = float(tank_pct)
    drain = 2.0
    dl = str(demand_level or "LOW").upper()
    if dl == "CRITICAL":
        drain = 12.0
    elif dl == "HIGH":
        drain = 8.0
    elif dl == "MEDIUM":
        drain = 5.0
    if forecast_total is not None:
        drain += min(8.0, float(forecast_total) / 1200.0)
    return round(max(0.0, min(100.0, pct - drain)), 1)


def _pump_for_tank(multi_maintenance: List[Dict[str, Any]], tank_id: str) -> Dict[str, Any] | None:
    tid = str(tank_id)
    for pm in multi_maintenance:
        if str(pm.get("tank_id")) == tid:
            return pm
    for pump_id, linked_tank in _PUMP_TO_TANK.items():
        if linked_tank == tid:
            for pm in multi_maintenance:
                if str(pm.get("pump_id")) == pump_id:
                    return pm
    return None


def _tank_brief_line(
    *,
    tank_id: str,
    tank_type: str,
    level: float,
    level_state: str,
    demand_level: str,
    pump_risk: str,
    linked_pump: str,
) -> str:
    label = _TANK_TYPE_LABEL.get(str(tank_type or "").upper(), tank_type or "Storage")
    if level_state == "NORMAL":
        return (
            f"{tank_id} ({label}): {level:.1f}% — stable (above 50% operating band). "
            f"24h demand forecast {demand_level}; no resupply required."
        )
    if level_state == "LOW":
        return (
            f"{tank_id} ({label}): {level:.1f}% (LOW). "
            f"Demand {demand_level}; schedule resupply within ~12h to stay above critical band."
        )
    return (
        f"{tank_id} ({label}): {level:.1f}% (CRITICAL). "
        f"Demand {demand_level}; emergency resupply recommended — equipment {linked_pump} risk {pump_risk}."
    )


def build_ai_site_briefs(supervisor_out: Dict[str, Any]) -> tuple[str, List[Dict[str, Any]]]:
    insights = supervisor_out.get("multi_tank_insights") or []
    forecasts = {str(f.get("tank_id")): f for f in (supervisor_out.get("multi_forecasts") or [])}
    maintenance = supervisor_out.get("multi_maintenance") or []

    briefs: List[Dict[str, Any]] = []
    stable = 0
    attention = 0

    for tank in insights:
        tid = str(tank.get("tank_id") or "")
        level = float(tank.get("level_percentage", 0.0))
        state = str(tank.get("level_state") or derive_level_state(level))
        ttype = str(tank.get("type") or "")
        fc = forecasts.get(tid, {})
        demand_level = str(fc.get("demand_level") or "LOW").upper()
        pm = _pump_for_tank(maintenance, tid)
        linked_pump = str(pm.get("pump_id")) if pm else "—"
        if linked_pump == "—":
            for pump_id, linked_tank in _PUMP_TO_TANK.items():
                if linked_tank == tid:
                    linked_pump = pump_id
                    break
        pump_risk = str(pm.get("risk_level") if pm else "LOW").upper()

        if state == "NORMAL":
            stable += 1
        else:
            attention += 1

        line = _tank_brief_line(
            tank_id=tid,
            tank_type=ttype,
            level=level,
            level_state=state,
            demand_level=demand_level,
            pump_risk=pump_risk,
            linked_pump=linked_pump,
        )
        briefs.append(
            {
                "tank_id": tid,
                "type": ttype,
                "level_percentage": level,
                "level_state": state,
                "demand_level": demand_level,
                "linked_pump_id": linked_pump,
                "pump_risk_level": pump_risk,
                "line": line,
            }
        )

    n = len(briefs)
    if attention == 0:
        site = f"Site BLD_001: all {n} storage units within normal bands; predictive checks show no urgent action."
    else:
        site = (
            f"Site BLD_001: {stable} unit(s) stable, {attention} need attention — "
            "review forecast-driven resupply and equipment inspection below."
        )
    return site, briefs


def _overlay_worst_tank_insight(
    multi_tank_insights: List[Dict[str, Any]],
    scenario_tank_status: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Merge rotated CSV worst-case level into live insights for one tank."""
    if not multi_tank_insights or not scenario_tank_status:
        return multi_tank_insights

    scenario_id = str(scenario_tank_status.get("tank_id") or "")
    scenario_pct = float(scenario_tank_status.get("level_percentage", 0.0))
    scenario_state = str(
        scenario_tank_status.get("level_state") or derive_level_state(scenario_pct)
    )
    scenario_type = scenario_tank_status.get("type")

    out = [dict(t) for t in multi_tank_insights]
    target_idx = None
    for i, row in enumerate(out):
        if str(row.get("tank_id")) == scenario_id:
            target_idx = i
            break

    if target_idx is None:
        target_idx = min(
            range(len(out)),
            key=lambda i: float(out[i].get("level_percentage", 0.0)),
        )

    out[target_idx] = {
        **out[target_idx],
        "level_percentage": scenario_pct,
        "level_state": scenario_state,
        "type": scenario_type or out[target_idx].get("type"),
        "scenario_overlay": True,
    }
    return out


def _run_forecast_via_agent(building_id: str, tank_pct: float) -> Dict[str, Any]:
    """
    Run forecast through Forecast Agent (agent -> model), then normalize output
    to /water/run response schema expected by frontend.
    """
    try:
        with agent_span(
            "forecast-agent",
            input_data={"building_id": building_id, "tank_pct": tank_pct},
        ):
            agent_out = run_forecast_agent(building_id=building_id)
        raw = agent_out.get("ml_forecast_raw") or {}
        forecast_total = float(raw.get("forecast_total", agent_out.get("forecast_total", 0.0)) or 0.0)
        demand_level = str(raw.get("demand_level", agent_out.get("demand_level", "LOW")) or "LOW").upper()
        # Preserve existing predictive urgency behavior tied to current storage level.
        if tank_pct < CONFIG["tank_critical"]:
            demand_level = "CRITICAL"
        elif tank_pct < CONFIG["tank_low"] and demand_level == "LOW":
            demand_level = "MEDIUM"
        recommendation = (
            agent_out.get("ml_recommendation")
            or agent_out.get("reasoning")
            or "Forecast agent completed."
        )
        if tank_pct < CONFIG["tank_critical"]:
            recommendation = "Storage level critically low. Supply replenishment recommended ASAP despite demand forecast."
        elif tank_pct < CONFIG["tank_low"] and "refill" not in str(recommendation).lower():
            recommendation = (
                "Storage level is low. Schedule supply replenishment soon based on demand forecast."
            )
        return {
            "status": str(raw.get("status", "ok")),
            "asset_id": building_id,
            "horizon_hours": int(raw.get("horizon_hours", 24)),
            "forecast_total": forecast_total,
            "demand_level": demand_level,
            "recommendation": recommendation,
            "forecast_start": raw.get("forecast_start"),
            "forecast_end": raw.get("forecast_end"),
            "peak_hour": raw.get("peak_hour"),
            "top_3_hours": raw.get("top_3_hours", []),
            "forecast_series": raw.get("forecast_series", []),
            "model_name": raw.get("model_name", "prophet_v1"),
            "agent_reasoning": agent_out.get("reasoning"),
        }
    except Exception as e:
        print(f"⚠️ Forecast agent execution failed: {e}")
        return {
            "status": "error",
            "asset_id": building_id,
            "horizon_hours": 24,
            "forecast_total": 0.0,
            "demand_level": "LOW",
            "recommendation": "Forecast temporarily unavailable. Continue close monitoring.",
            "confidence_level": "Low",
            "peak_hour": None,
            "top_3_hours": [],
            "forecast_series": [],
            "model_name": "unavailable",
            "error": str(e),
        }


def supervisor_decision(
    *,
    system_state: Dict[str, Any],
    forecast: Dict[str, Any],
    maintenance: Dict[str, Any],
    langgraph_result: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Central decision policy:
    detect -> predict -> decide (alerts + task intents + operator summary)
    """
    tank = system_state.get("tank_status", {})
    pump = system_state.get("pump_status", {})
    telemetry = pump.get("telemetry", {}) if isinstance(pump, dict) else {}
    signals = maintenance.get("signals", {}) if isinstance(maintenance, dict) else {}

    tank_pct = float(tank.get("level_percentage", 0.0))
    risk_level = str(maintenance.get("risk_level", "LOW")).upper()
    demand_level = str(forecast.get("demand_level", "LOW")).upper()
    tech_pick = _pick_technician_assignment(langgraph_result)
    technician_name = str(tech_pick.get("technician_name", "Unassigned"))

    tank_type_raw = tank.get("type")
    tank_type = str(tank_type_raw).strip().upper() if tank_type_raw is not None else ""

    alerts: List[Dict[str, Any]] = []
    task_intents: List[Dict[str, Any]] = []
    notification_intents: List[Dict[str, Any]] = []
    technician_assignment: Dict[str, Any] | None = None
    technician_assignments: List[Dict[str, Any]] = []

    # 1) LOW / CRITICAL PROCESS FLUID
    tank_failed = tank_pct < CONFIG["tank_low"]
    if tank_failed:
        tank_alert = {
            "type": "CRITICAL" if tank_pct <= CONFIG["tank_critical"] else "WARNING",
            "asset": "TANK",
            "message": (
                f"Storage {tank.get('tank_id', 'unit')} level predicted to stress supply at {tank_pct:.1f}%. "
                "Schedule resupply to maintain process continuity."
            ),
            "details": {
                "level_percentage": tank_pct,
                "scenario": "tank_low_level",
            },
            "action": "Schedule resupply",
        }
        alerts.append(tank_alert)
        notification_intents.append(
            {
                "type": "ALERT",
                "asset": "TANK",
                "category": "WATER_LEVEL",
                "alert_type": tank_alert["type"],
                "message": tank_alert["message"],
                "details": tank_alert["details"],
                "action": tank_alert["action"],
            }
        )
        task_intents.append(
            {
                "title": "Emergency supply replenishment" if tank_pct <= CONFIG["tank_critical"] else "Schedule supply replenishment",
                "description": f"Tank low at {tank_pct:.1f}%. Supply replenishment required.",
                "asset_type": "water",
                "asset_id": tank.get("tank_id"),
                "priority": "CRITICAL" if tank_pct <= CONFIG["tank_critical"] else "HIGH",
                "sla_hours": 2 if tank_pct <= CONFIG["tank_critical"] else 6,
            }
        )

    # 2) PROACTIVE REFILL
    if demand_level in {"HIGH", "CRITICAL"} and tank_pct < 60:
        proactive_alert = {
            "type": "WARNING",
            "asset": "TANK",
            "message": "Process fluid level is expected to drop. Supply replenishment has been scheduled proactively.",
            "details": {"forecast_demand_level": demand_level, "level_percentage": tank_pct},
            "action": "Task created / Proactive supply replenishment scheduled",
        }
        alerts.append(proactive_alert)
        notification_intents.append(
            {
                "type": "ALERT",
                "asset": "TANK",
                "category": "WATER_LEVEL",
                "alert_type": proactive_alert["type"],
                "message": proactive_alert["message"],
                "details": proactive_alert["details"],
                "action": proactive_alert["action"],
            }
        )
        task_intents.append(
            {
                "title": "Proactive supply replenishment",
                "description": f"Forecast={demand_level} with tank at {tank_pct:.1f}%.",
                "asset_type": "water",
                "asset_id": tank.get("tank_id"),
                "priority": "HIGH",
                "sla_hours": 6,
            }
        )

    # 3) PUMP FAILURE
    high_vibration = bool(signals.get("high_vibration", False))
    high_temperature = bool(signals.get("high_temperature", False))
    low_pressure = bool(signals.get("low_pressure", False))
    low_flow = bool(signals.get("low_flow", False))
    pump_failed = high_vibration or high_temperature or risk_level in {"HIGH", "CRITICAL"}
    if pump_failed:
        technician_assignments = _build_multi_technician_assignments(
            [str(pump.get("pump_id") or "PUMP")],
            langgraph_result=langgraph_result,
        )
        primary_tech = technician_assignments[0] if technician_assignments else tech_pick
        technician_assignment = {
            "technician_id": primary_tech.get("technician_id"),
            "technician_name": primary_tech.get("technician_name") or technician_name,
            "task_type": "Inspect Equipment",
            "asset_id": pump.get("pump_id"),
            "status": primary_tech.get("status", tech_pick.get("status", "assigned")),
            "source": primary_tech.get("source", tech_pick.get("source")),
            "skills": tech_pick.get("skills"),
        }
        pump_alert = {
            "type": "CRITICAL" if risk_level == "CRITICAL" else "WARNING",
            "asset": "PUMP",
            "message": (
                f"Pump failure risk detected. Technician {technician_assignment.get('technician_name')} has been assigned.\n"
                f"Vibration: {float(telemetry.get('vibration_mm_s', 0.0)):.2f} mm/s, "
                f"Temperature: {float(telemetry.get('temperature_celsius', 0.0)):.1f} degC, "
                f"Pressure: {float(telemetry.get('pressure_psi', 0.0)):.1f} psi. "
                "Ensure backup supply and maintain process continuity for the next few hours."
            ),
            "details": {
                "vibration": float(telemetry.get("vibration_mm_s", 0.0)),
                "temperature": float(telemetry.get("temperature_celsius", 0.0)),
                "pressure": float(telemetry.get("pressure_psi", 0.0)),
                "current": float(telemetry.get("current_amps", 0.0)),
                "flow": float(telemetry.get("flow_rate_lpm", 0.0)),
                "technician_name": technician_assignment.get("technician_name"),
                "scenario": "pump_failure_risk",
            },
            "action": f"Technician assigned ({technician_assignment.get('technician_name')})",
        }
        alerts.append(pump_alert)
        notification_intents.append(
            {
                "type": "ALERT",
                "asset": "PUMP",
                "category": "PUMP_FAILURE",
                "alert_type": pump_alert["type"],
                "message": pump_alert["message"],
                "details": pump_alert["details"],
                "action": pump_alert["action"],
            }
        )
        task_intents.append(
            {
                "title": "Inspect Pump",
                "description": (
                    f"Risk={risk_level}. Vib={float(telemetry.get('vibration_mm_s', 0.0)):.2f}, "
                    f"Temp={float(telemetry.get('temperature_celsius', 0.0)):.1f}, "
                    f"Pressure={float(telemetry.get('pressure_psi', 0.0)):.1f}"
                ),
                "asset_type": "pump",
                "asset_id": pump.get("pump_id"),
                "priority": "CRITICAL" if risk_level == "CRITICAL" else "HIGH",
                "sla_hours": 2 if risk_level == "CRITICAL" else 4,
            }
        )

    # 4) PUMP INEFFICIENCY
    operating = str(pump.get("operating_state", "")).lower()
    if operating == "running" and low_flow and not (high_vibration or high_temperature):
        ineff_alert = {
            "type": "WARNING",
            "asset": "PUMP",
            "message": "Pump is operational but not delivering expected flow. Inspection has been scheduled.",
            "details": {
                "flow": float(telemetry.get("flow_rate_lpm", 0.0)),
                "pressure": float(telemetry.get("pressure_psi", 0.0)),
            },
            "action": "Task created / Pump inspection",
        }
        alerts.append(ineff_alert)
        notification_intents.append(
            {
                "type": "ALERT",
                "asset": "PUMP",
                "category": "PUMP_FAILURE",
                "alert_type": ineff_alert["type"],
                "message": ineff_alert["message"],
                "details": ineff_alert["details"],
                "action": ineff_alert["action"],
            }
        )

    # 5) COMBINED WORST SCENARIO: low storage + pump failure risk
    if tank_failed and pump_failed:
        system_alert = {
            "type": "CRITICAL",
            "asset": "SYSTEM",
            "message": (
                "Combined risk: storage is low and pump is under failure-risk inspection. "
                "Ensure backup supply and maintain process continuity while equipment repair is in progress."
            ),
            "details": {
                "tank_level_percentage": tank_pct,
                "pump_risk_level": risk_level,
                "scenario": "combined_tank_and_pump_failure",
            },
            "action": "Backup supply + maintenance workflow activated",
        }
        alerts.append(system_alert)
        notification_intents.append(
            {
                "type": "ALERT",
                "asset": "SYSTEM",
                "category": "SYSTEM",
                "alert_type": system_alert["type"],
                "message": system_alert["message"],
                "details": system_alert["details"],
                "action": system_alert["action"],
            }
        )

    if tank_pct < CONFIG["tank_low"]:
        if tank_type == "WFI":
            if tank_pct <= CONFIG["tank_critical"]:
                ai_summary = (
                    "⚠️ WFI tank level is critically low. Immediate refill required to maintain sterile operations."
                )
            else:
                ai_summary = (
                    "⚠️ WFI below operating band; replenish to protect compounding and WFI loops."
                )
        elif tank_type == "PW":
            ai_summary = (
                "⚠️ Purified Water storage low; protect downstream compounding, CIP, and PW users."
            )
        elif tank_type == "SOLVENT":
            ai_summary = "⚠️ Solvent storage low; verify batch alignment and dispensing continuity."
        elif tank_type == "NITROGEN":
            ai_summary = "⚠️ Nitrogen utility low; verify blanketing and header backup."
        elif tank_type == "AIR":
            ai_summary = "⚠️ Process air buffer low; verify header pressure and backup compressors."
        else:
            ai_summary = "⚠️ Critical process fluid level detected. Immediate supply replenishment recommended to avoid outage."
        ai_reasoning = "Tank has dropped below the 50% normal operating band. Predictive models flag elevated outage risk if resupply is delayed."
        ai_priority = "CRITICAL"
        ai_action = "emergency_refill"
    elif risk_level in {"HIGH", "CRITICAL"}:
        ai_summary = "⚠️ Pump health risk elevated for utility headers. Maintenance inspection has been prioritized."
        ai_reasoning = "Telemetry signals indicate elevated pump stress and possible failure conditions."
        ai_priority = "HIGH"
        ai_action = "inspect_pump"
    elif tank_pct < 70:
        if tank_type == "WFI":
            ai_summary = (
                "⚠️ WFI level moderate; monitor loop quality and schedule top-up before sterilization peaks."
            )
        elif tank_type == "SOLVENT":
            ai_summary = "⚠️ Solvent levels fluctuating; monitor closely for batch consistency."
        elif tank_type == "PW":
            ai_summary = "⚠️ PW level moderate; schedule system review and replenish ahead of compounding peaks."
        elif tank_type == "NITROGEN":
            ai_summary = (
                "⚠️ Nitrogen header moderate reserve; monitor blanket and purge usage over the next shifts."
            )
        elif tank_type == "AIR":
            ai_summary = (
                "⚠️ Instrument air margin moderate; monitor demand swings from packaging lines."
            )
        else:
            ai_summary = "⚠️ Process fluid level is moderate. Monitor consumption closely over next 24 hours."
        ai_reasoning = "Moderate consumption trend detected. Supply replenishment should be scheduled within next 6-12 hours to prevent crisis."
        ai_priority = "HIGH"
        ai_action = "scheduled_refill"
    else:
        if tank_type == "WFI":
            ai_summary = "✅ WFI system operating within sterile utility limits."
        elif tank_type == "PW":
            ai_summary = "✅ Purified Water supply stable for current operations."
        elif tank_type == "SOLVENT":
            ai_summary = (
                "✅ Solvent inventory within band; maintain vent relief checks during transfers."
            )
        elif tank_type == "NITROGEN":
            ai_summary = "✅ Nitrogen supply stable for blanketing and pressurization systems."
        elif tank_type == "AIR":
            ai_summary = "✅ Process air stable for instrument and utility demand."
        else:
            ai_summary = "✅ Process utility system operating within normal parameters."
        ai_reasoning = "Reservoir is in good operational condition. Normal consumption patterns observed."
        ai_priority = "LOW"
        ai_action = "monitor"

    return {
        "alerts": alerts,
        "task_intents": task_intents,
        "notification_intents": notification_intents,
        "technician_assignment": technician_assignment,
        "technician_assignments": technician_assignments,
        "ai_summary": ai_summary,
        "ai_reasoning": ai_reasoning,
        "ai_priority": ai_priority,
        "ai_action": ai_action,
    }


def supervisor_run(
    *,
    system_state: Dict[str, Any],
    building_id: str,
    mode: str,
) -> Dict[str, Any]:
    """
    Supervisor execution (domain logic + agent triggers + model/tool calls).
    Returns ONLY data (no side-effects like tasks/notifications).
    """
    tank_status = system_state.get("tank_status", {})
    pump_status = system_state.get("pump_status", {})

    assets = system_state.get("assets", {})
    water_assets = assets.get("water", {}) if isinstance(assets, dict) else {}
    tanks = water_assets.get("tanks", []) or []
    pumps = water_assets.get("pumps", []) or []

    resolved_tank_mode = str(
        system_state.get("view_modes", {}).get("tank") or mode
    ).lower()
    scenario_tank_status = system_state.get("tank_status", {}) or {}

    # Primary tank: worst-case uses CSV scenario; latest uses lowest live MQTT level.
    if tanks:
        if resolved_tank_mode == "worst" and scenario_tank_status.get("tank_id"):
            tank_status = {
                **min(
                    tanks,
                    key=lambda x: float(x.get("level_percentage", 0.0)),
                ),
                **scenario_tank_status,
            }
            print(f"[ORCH] Primary tank (worst scenario): {tank_status.get('tank_id')}")
        else:
            primary_tank = min(
                tanks, key=lambda x: float(x.get("level_percentage", 0.0))
            )
            tank_status = primary_tank
            print(f"[ORCH] Primary tank selected: {primary_tank}")

    # Primary pump: worst live telemetry when pump_mode is latest; worst mode keeps CSV pump_status.
    resolved_pump_mode = str(
        system_state.get("view_modes", {}).get("pump") or mode
    ).lower()
    if pumps and resolved_pump_mode == "latest":
        primary_pump_row = min(pumps, key=_pump_severity_sort_key)
        pump_status = format_pump_status_for_building(building_id, primary_pump_row)
        print(f"[ORCH] Primary pump selected (nominal): {primary_pump_row.get('pump_id')}")
    elif pumps and resolved_pump_mode == "worst":
        primary_pump_row = max(pumps, key=_pump_severity_sort_key)
        pump_status = format_pump_status_for_building(building_id, primary_pump_row)
        print(f"[ORCH] Primary pump selected (worst telemetry): {primary_pump_row.get('pump_id')}")

    multi_tank_insights: List[Dict[str, Any]] = []
    for tank in tanks:
        level = float(tank.get("level_percentage", 0.0))
        multi_tank_insights.append(
            {
                "tank_id": tank.get("tank_id"),
                "level_percentage": level,
                "level_state": derive_level_state(level),
                "type": tank.get("type"),
            }
        )

    if resolved_tank_mode == "worst" and scenario_tank_status.get("level_percentage") is not None:
        multi_tank_insights = _overlay_worst_tank_insight(
            multi_tank_insights, scenario_tank_status
        )

    multi_forecasts: List[Dict[str, Any]] = []
    multi_maintenance: List[Dict[str, Any]] = []

    multi_pump_insights: List[Dict[str, Any]] = []
    for pump in pumps:
        vib = _float_or_none(pump.get("vibration_mm_s"))
        temp = _float_or_none(pump.get("temperature_celsius"))
        insight: Dict[str, Any] = {
            "pump_id": pump.get("pump_id") if isinstance(pump, dict) else None,
            "status": pump_insight_status(vib, temp),
        }
        if vib is not None:
            insight["vibration_mm_s"] = vib
        if temp is not None:
            insight["temperature_celsius"] = temp
        if pump.get("health") is not None:
            insight["health"] = pump.get("health")
        multi_pump_insights.append(insight)

    tank_pct = float(tank_status.get("level_percentage", 0.0))

    agent_plan = _supervisor_agent_plan(
        {"tank_status": tank_status, "pump_status": pump_status},
        mode,
        pumps=pumps,
        tanks=tanks,
    )

    if agent_plan["run_forecast_agent"]:
        forecast_result = _run_forecast_via_agent(building_id=building_id, tank_pct=tank_pct)
    else:
        forecast_result = {
            "status": "skipped",
            "asset_id": building_id,
            "horizon_hours": 24,
            "forecast_total": 0.0,
            "demand_level": "LOW",
            "recommendation": "Forecast agent not triggered by supervisor.",
        }

    if agent_plan["run_forecast_agent"]:
        for tank in tanks:
            tank_id = tank.get("tank_id")
            each_tank_pct = float(tank.get("level_percentage", 0.0))

            try:
                result = forecast_water_demand(
                    asset_id=building_id,   # ✅ FIXED
                    horizon_hours=24,
                    tank_pct=each_tank_pct,
                    tank_id=tank_id,
                )
            except Exception as e:
                print("MULTI FORECAST ERROR:", e)
                result = {}

            demand_level = str(result.get("demand_level", "LOW")).upper()
            forecast_total = result.get("forecast_total")
            multi_forecasts.append(
                {
                    "tank_id": tank_id,
                    "forecast_total": forecast_total,
                    "demand_level": demand_level,
                    "recommendation": result.get("recommendation", "Forecast generated"),
                    "status": result.get("status", "ok"),
                    "horizon_hours": result.get("horizon_hours", 24),
                    "predicted_level": _forecast_predicted_level(
                        each_tank_pct, demand_level, forecast_total
                    ),
                    "trend": (
                        "declining"
                        if demand_level in {"HIGH", "CRITICAL"}
                        else "stable"
                    ),
                }
            )

    pump_id = pump_status.get("pump_id") or f"PUMP_{building_id}_01"
    langgraph_pump_id = (
        _map_pump_id_to_model_id(str(pump_id))
        if _is_pump_id_mapped(str(pump_id))
        else str(pump_id)
    )
    if agent_plan["run_maintenance_agent"]:
        langgraph_result = _get_langgraph_analysis(
            pump_id=langgraph_pump_id, tank_pct=tank_pct
        )
        if str(langgraph_result.get("status", "")).lower() == "skipped":
            langgraph_result = dict(_DEMO_LANGGRAPH_DISABLED)
    else:
        langgraph_result = {
            "status": "skipped",
            "reason": "Maintenance workflow not triggered by supervisor plan",
        }

    maintenance_result = _build_maintenance_output(pump_status, langgraph_result)

    decision = supervisor_decision(
        system_state={
            "tank_status": tank_status,
            "pump_status": pump_status,
        },
        forecast=forecast_result,
        maintenance=maintenance_result,
        langgraph_result=langgraph_result,
    )

    for pump in pumps:
        pump_id = pump.get("pump_id")

        if not pump_id:
            continue

        model_pump_id = _map_pump_id_to_model_id(str(pump_id))

        vib = _float_or_none(pump.get("vibration_mm_s"))
        temp = _float_or_none(pump.get("temperature_celsius"))
        pump_tank_id = pump.get("tank_id")
        health_score = pump.get("health")

        try:
            live_metrics = None
            if vib is not None and temp is not None:
                live_metrics = {
                    "vibration_mm_s": vib,
                    "temperature_celsius": temp,
                    "current_amps": pump.get("current_amps"),
                    "flow_rate_lpm": pump.get("flow_rate_lpm"),
                    "pressure_psi": pump.get("pressure_psi"),
                    "health": health_score,
                    "status": pump.get("status"),
                }
            result = predict_failure_risk(
                asset_id=model_pump_id,
                live_metrics=live_metrics,
            )
            risk_level = _apply_live_maintenance_risk(
                risk_level=str(result.get("risk_level", "UNKNOWN")).upper(),
                pump=pump,
                tanks=tanks,
            )
            risk_score = result.get("risk_score")
            model_risk_level = str(result.get("risk_level", risk_level)).upper()
            (
                risk_level,
                risk_score,
                model_risk_level,
                live_risk_level,
                pm_signals,
            ) = _blend_maintenance_with_live(
                risk_level,
                risk_score,
                result.get("signals", []),
                vib,
                temp,
                health_score,
            )
            risk_level = _apply_live_maintenance_risk(
                risk_level=risk_level,
                pump=pump,
                tanks=tanks,
            )
            signals = _normalize_maintenance_signals(
                pm_signals,
                risk_level,
                vib,
                temp,
            )

            risk_level = _cap_pump_risk_for_healthy_supply(risk_level, pump, tanks)

            multi_maintenance.append(
                {
                    "pump_id": pump_id,
                    "model_pump_id": model_pump_id,
                    "risk_score": risk_score,
                    "risk_level": risk_level,
                    "model_risk_level": model_risk_level,
                    "live_risk_level": live_risk_level,
                    "data_source": result.get("data_source"),
                    "signals": signals,
                    "status": "ok",
                    "health_score": health_score,
                    "vibration_mm_s": vib,
                    "temperature_celsius": temp,
                    "tank_id": pump_tank_id,
                }
            )

        except Exception as e:
            print(f"[MAINTENANCE ERROR] Pump {pump_id}: {e}")

            risk_level = _apply_live_maintenance_risk(
                risk_level="UNKNOWN",
                pump=pump,
                tanks=tanks,
            )
            risk_score = None
            (
                risk_level,
                risk_score,
                model_risk_level,
                live_risk_level,
                pm_signals,
            ) = _blend_maintenance_with_live(
                risk_level,
                risk_score,
                [],
                vib,
                temp,
                health_score,
            )
            signals = _normalize_maintenance_signals(pm_signals, risk_level, vib, temp)
            risk_level = _cap_pump_risk_for_healthy_supply(risk_level, pump, tanks)

            multi_maintenance.append(
                {
                    "pump_id": pump_id,
                    "model_pump_id": model_pump_id,
                    "risk_score": risk_score,
                    "risk_level": risk_level,
                    "model_risk_level": model_risk_level,
                    "live_risk_level": live_risk_level,
                    "signals": signals,
                    "status": "failed",
                    "health_score": health_score,
                    "vibration_mm_s": vib,
                    "temperature_celsius": temp,
                    "tank_id": pump_tank_id,
                }
            )

    stressed_pump_ids = [
        str(m.get("pump_id"))
        for m in multi_maintenance
        if str(m.get("risk_level", "LOW")).upper() in {"HIGH", "CRITICAL"}
    ]
    technician_assignments = _build_multi_technician_assignments(
        stressed_pump_ids,
        langgraph_result=langgraph_result,
    )
    if technician_assignments:
        decision["technician_assignments"] = technician_assignments
        if not decision.get("technician_assignment"):
            first = technician_assignments[0]
            decision["technician_assignment"] = {
                "technician_id": first.get("technician_id"),
                "technician_name": first.get("technician_name"),
                "task_type": first.get("task_type"),
                "asset_id": first.get("pump_id"),
                "status": first.get("status", "assigned"),
                "source": first.get("source", "technician_service"),
            }

    site_dispatch = _site_technician_assignment(
        multi_tank_insights=multi_tank_insights,
        multi_maintenance=multi_maintenance,
        langgraph_result=langgraph_result,
        technician_assignments=decision.get("technician_assignments"),
    )
    if site_dispatch:
        decision["technician_assignment"] = site_dispatch
    elif not decision.get("technician_assignment"):
        decision["technician_assignment"] = None

    return {
        "tank_pct": tank_pct,
        "tank_status": tank_status,
        "pump_status": pump_status,
        "forecast_result": forecast_result,
        "maintenance_result": maintenance_result,
        "langgraph_result": langgraph_result,
        "alerts": decision["alerts"],
        "task_intents": decision["task_intents"],
        "notification_intents": decision["notification_intents"],
        "technician_assignment": decision["technician_assignment"],
        "technician_assignments": decision.get("technician_assignments", []),
        "ai_summary": decision["ai_summary"],
        "ai_reasoning": decision["ai_reasoning"],
        "ai_priority": decision["ai_priority"],
        "ai_action": decision["ai_action"],
        "multi_tank_insights": multi_tank_insights,
        "multi_pump_insights": multi_pump_insights,
        "multi_forecasts": multi_forecasts,
        "multi_maintenance": multi_maintenance,
        "agent_plan": agent_plan,
    }


def _build_agents_status(
    agent_plan: Dict[str, Any],
    forecast_result: Dict[str, Any],
    langgraph_result: Dict[str, Any],
) -> Dict[str, Any]:
    lg_status = str(langgraph_result.get("status", "skipped")).lower()
    forecast_ok = str(forecast_result.get("status", "ok")).lower() not in {
        "error",
        "skipped",
    }
    maintenance_ran = bool(agent_plan.get("run_maintenance_agent"))
    return {
        "forecast": "active" if agent_plan.get("run_forecast_agent") and forecast_ok else "standby",
        "maintenance_workflow": (
            "active"
            if maintenance_ran and lg_status == "real"
            else "error"
            if maintenance_ran and lg_status == "error"
            else "standby"
            if not maintenance_ran
            else lg_status
        ),
        "langgraph_status": lg_status,
        "routing_available": bool(langgraph_result.get("routing_assignments")),
    }


def _sync_system_state_tank(
    system_state: Dict[str, Any],
    supervisor_tank_status: Dict[str, Any],
    building_id: str,
) -> None:
    """Align nested system_state tank with supervisor primary without dropping MQTT fields."""
    assets = system_state.setdefault("assets", {})
    water = assets.setdefault("water", {})
    existing = dict(water.get("tank") or {})
    primary = dict(supervisor_tank_status or {})
    merged = {**existing, **primary}

    tank_id = merged.get("tank_id")
    for tank in water.get("tanks") or []:
        if tank.get("tank_id") != tank_id:
            continue
        for key in ("type", "timestamp", "level_state", "level_percentage"):
            if merged.get(key) is None and tank.get(key) is not None:
                merged[key] = tank.get(key)
        break

    if merged.get("building_id") is None:
        merged["building_id"] = building_id
    if merged.get("status") is None:
        merged["status"] = "ok"

    capacity = float(merged.get("capacity_liters") or 5000)
    if merged.get("capacity_liters") is None:
        merged["capacity_liters"] = capacity

    level_pct = merged.get("level_percentage")
    if merged.get("current_level_liters") is None and level_pct is not None:
        merged["current_level_liters"] = round(float(level_pct) / 100.0 * capacity, 2)

    if merged.get("level_state") is None and level_pct is not None:
        merged["level_state"] = derive_level_state(float(level_pct))

    water["tank"] = merged
    system_state["tank_status"] = merged


def execution_layer(
    *,
    building_id: str,
    notification_intents: List[Dict[str, Any]],
    task_intents: List[Dict[str, Any]],
    task_service: Any,
    notification_service: Any,
) -> Dict[str, Any]:
    """
    Execution layer: side-effects only (persist tasks + emit notifications).
    Returns created artifacts for UI.
    """
    created_tasks: List[Dict[str, Any]] = []
    for intent in task_intents:
        asset_id = intent.get("asset_id")
        if not asset_id:
            continue
        created_tasks.append(
            task_service.create_task(
                title=intent["title"],
                description=intent["description"],
                asset_type=intent["asset_type"],
                asset_id=asset_id,
                building_id=building_id,
                priority=intent["priority"],
                sla_hours=intent["sla_hours"],
            )
        )

    created_notifications: List[Dict[str, Any]] = []
    for idx, intent in enumerate(notification_intents):
        related_task_id: Optional[str] = None
        if idx < len(created_tasks):
            related_task_id = created_tasks[idx].get("task_id")
        asset = intent.get("asset")
        category = intent.get("category", "SYSTEM")
        alert_type = str(intent.get("alert_type", "WARNING")).upper()
        if alert_type == "CRITICAL":
            severity = "CRITICAL"
        elif alert_type == "WARNING":
            severity = "HIGH"
        else:
            severity = "MEDIUM"
        created_notifications.append(
            notification_service.create_notification(
                type=intent.get("type", "ALERT"),
                category=category,
                asset=asset,
                title=f"{asset} {alert_type}",
                message=intent["message"],
                severity=severity,
                details=intent.get("details"),
                action=intent.get("action"),
                building_id=building_id,
                related_task_id=related_task_id,
            )
        )

    return {
        "created_tasks": created_tasks,
        "created_notifications": created_notifications,
    }


def run_water_orchestration(
    *,
    building_id: str,
    mode: str,
    at_time: str | None,
    system_state: Dict[str, Any],
    task_service: Any,
    notification_service: Any,
) -> Dict[str, Any]:
    """
    Central orchestration for /water/run.
    Route should only call this function with prepared inputs.
    """
    view_modes = system_state.get("view_modes", {}) if isinstance(system_state, dict) else {}
    tank_mode = str(view_modes.get("tank") or mode)
    pump_mode = str(view_modes.get("pump") or mode)
    tank_status = system_state.get("tank_status") or {}
    pump_status = system_state.get("pump_status") or {}

    with trace_water_run(
        session_id=f"{building_id}:{mode}",
        metadata={
            "building_id": building_id,
            "mode": mode,
            "tank_mode": tank_mode,
            "pump_mode": pump_mode,
            "tank_id": tank_status.get("tank_id"),
            "tank_pct": tank_status.get("level_percentage"),
            "pump_id": pump_status.get("pump_id"),
        },
    ):
        return _run_water_orchestration_body(
            building_id=building_id,
            mode=mode,
            at_time=at_time,
            system_state=system_state,
            task_service=task_service,
            notification_service=notification_service,
        )


def _run_water_orchestration_body(
    *,
    building_id: str,
    mode: str,
    at_time: str | None,
    system_state: Dict[str, Any],
    task_service: Any,
    notification_service: Any,
) -> Dict[str, Any]:
    # 1) Supervisor returns ONLY data + intents (no side-effects).
    supervisor_out = supervisor_run(
        system_state=system_state,
        building_id=building_id,
        mode=mode,
    )

    # 2) Execution layer performs side-effects (persist tasks + emit notifications).
    exec_out = execution_layer(
        building_id=building_id,
        notification_intents=supervisor_out["notification_intents"],
        task_intents=supervisor_out["task_intents"],
        task_service=task_service,
        notification_service=notification_service,
    )

    tank_status = supervisor_out.get("tank_status", {})
    pump_status = supervisor_out.get("pump_status", {})
    tank_pct = supervisor_out.get("tank_pct", 0.0)

    _sync_system_state_tank(system_state, tank_status, building_id)
    tank_status = system_state.get("tank_status", tank_status)

    forecast_result = supervisor_out["forecast_result"]
    maintenance_result = supervisor_out["maintenance_result"]
    langgraph_result = supervisor_out["langgraph_result"]
    if str(langgraph_result.get("status", "")).lower() == "skipped":
        langgraph_result = dict(_DEMO_LANGGRAPH_DISABLED)

    agent_plan = supervisor_out.get("agent_plan") or {}
    agents_status = _build_agents_status(
        agent_plan, forecast_result, langgraph_result
    )
    site_live_status = system_state.get("site_live_status") or {
        "status": "unknown",
        "message": "Unknown",
    }

    alerts = supervisor_out["alerts"]
    created_tasks = exec_out["created_tasks"]
    created_notifications = exec_out["created_notifications"]

    ai_summary = supervisor_out["ai_summary"]
    ai_reasoning = supervisor_out["ai_reasoning"]
    ai_priority = supervisor_out["ai_priority"]
    ai_action = supervisor_out["ai_action"]
    technician_assignment = supervisor_out.get("technician_assignment")
    technician_assignments = supervisor_out.get("technician_assignments", [])

    ai_site_summary, ai_tank_briefs = build_ai_site_briefs(supervisor_out)

    WATER_STATE.building_id = building_id
    WATER_STATE.level_percentage = tank_pct
    WATER_STATE.level_state = tank_status.get("level_state", "NORMAL")
    WATER_STATE.last_mode = mode
    WATER_STATE.ai_summary = ai_summary

    return {
        "status": "ok",
        "building_id": building_id,
        "mode": mode,
        "at_time": at_time,
        "system_state": system_state,
        "tank_status": tank_status,
        "pump_status": pump_status,
        "forecast": forecast_result,
        "maintenance": maintenance_result,
        "alerts": alerts or [],
        "tasks": created_tasks or [],
        "created_tasks": created_tasks or [],
        "notifications": created_notifications,
        "message": "Supervisor run complete",
        "ai_summary": WATER_STATE.ai_summary,
        "ai_reasoning": ai_reasoning,
        "ai_priority": ai_priority,
        "ai_action": ai_action,
        "langgraph": langgraph_result,
        "technician_assignment": technician_assignment,
        "technician_assignments": technician_assignments,

        "multi_tank_insights": supervisor_out.get("multi_tank_insights", []),
        "multi_pump_insights": supervisor_out.get("multi_pump_insights", []),
        "multi_forecasts": supervisor_out.get("multi_forecasts", []),
        "multi_maintenance": supervisor_out.get("multi_maintenance", []),
        "ai_site_summary": ai_site_summary,
        "ai_tank_briefs": ai_tank_briefs,
        "site_live_status": site_live_status,
        "agents_status": agents_status,
    }




def monitor_site(site_id: str) -> Dict:
    """
    Monitor all assets at a site using LangGraph AI agents
    """
    print(f"\n{'='*70}")
    print(f"🏢 MONITORING PHARMA SITE: {site_id} (AI Agents)")
    print(f"{'='*70}\n")
    
    site_config = SITES.get(site_id)
    if not site_config:
        return {"error": f"Site {site_id} not found"}
    
    results = {
        "site_id": site_id,
        "site_name": site_config["name"],
        "timestamp": datetime.now().isoformat(),
        "pumps_analyzed": 0,
        "tasks_created": [],
        "critical_count": 0,
        "high_count": 0,
        "medium_count": 0,
        "low_count": 0,
        "assignments": [],
        "details": []
    }
    
    # Analyze each pump using LangGraph workflow
    for pump_id in site_config["pumps"]:
        print(f"🔍 Analyzing {pump_id} with AI agents...")
        
        try:
            # Run full LangGraph workflow (ML + LLM + Routing)
            workflow_result = run_langgraph_workflow(pump_id)
            
            results["pumps_analyzed"] += 1
            
            # Extract results
            priority = workflow_result.get("priority", "LOW")
            risk_score = workflow_result.get("risk_score", 0)
            action_type = workflow_result.get("action_type", "none")
            reasoning = workflow_result.get("reasoning", "N/A")
            
            # Count by priority
            if priority == "CRITICAL":
                results["critical_count"] += 1
            elif priority == "HIGH":
                results["high_count"] += 1
            elif priority == "MEDIUM":
                results["medium_count"] += 1
            else:
                results["low_count"] += 1
            
            # Add tasks
            if workflow_result.get("tasks"):
                results["tasks_created"].extend(workflow_result["tasks"])
            
            # Add assignments
            if workflow_result.get("assignments"):
                results["assignments"].extend(workflow_result["assignments"])
            
            # Store details
            results["details"].append({
                "pump_id": pump_id,
                "risk_score": risk_score,
                "priority": priority,
                "action_type": action_type,
                "reasoning": reasoning,
                "tasks": workflow_result.get("tasks", []),
                "assignments": workflow_result.get("assignments", [])
            })
            
            print(f"   ✅ {pump_id}: {priority} priority (Risk: {risk_score:.1%})\n")
            
        except Exception as e:
            print(f"   ❌ Error analyzing {pump_id}: {str(e)}\n")
            results["low_count"] += 1
    
    return results


def print_summary(results: Dict):
    """
    Print formatted summary of monitoring results
    """
    print("\n" + "="*70)
    print("📊 PHARMANET SITE MONITORING SUMMARY (AI Agents)")
    print("="*70)
    
    print(f"\n🏢 Site: {results['site_name']} ({results['site_id']})")
    print(f"⏰ Timestamp: {results['timestamp']}")
    
    print(f"\n📈 ANALYSIS RESULTS:")
    print(f"   Pumps Analyzed: {results['pumps_analyzed']}")
    print(f"   Tasks Created: {len(results['tasks_created'])}")
    print(f"   Technicians Assigned: {len(results['assignments'])}")
    
    print(f"\n🚨 PRIORITY BREAKDOWN:")
    print(f"   🔴 CRITICAL: {results['critical_count']}")
    print(f"   🟠 HIGH:     {results['high_count']}")
    print(f"   🟡 MEDIUM:   {results['medium_count']}")
    print(f"   🟢 LOW:      {results['low_count']}")
    
    if results['tasks_created']:
        print(f"\n📋 TASKS CREATED:")
        for idx, task in enumerate(results['tasks_created'], 1):
            print(f"\n   Task {idx}:")
            print(f"   {task['priority']}: {task['title']}")
            print(f"   SLA: {task['sla_hours']} hours")
            print(f"   Asset: {task['asset_id']}")
            print(f"   Action: {task['action_type']}")
    
    if results['assignments']:
        print(f"\n👷 TECHNICIAN ASSIGNMENTS:")
        for idx, assignment in enumerate(results['assignments'], 1):
            print(f"\n   Assignment {idx}:")
            print(f"   Task: {assignment['task_id']}")
            print(f"   Technician: {assignment['technician_name']}")
            print(f"   Priority: {assignment['priority']}")
            print(f"   Status: {assignment['status']}")
    
    if not results['tasks_created']:
        print(f"\n✅ No urgent tasks required - all assets operating normally")
    
    print("\n" + "="*70)
    
    if WATER_STATE:
        WATER_STATE.ai_summary = results

def monitor_all_sites() -> List[Dict]:
    """
    Monitor all configured sites
    """
    all_results = []
    
    for site_id in SITES.keys():
        results = monitor_site(site_id)
        all_results.append(results)
        print_summary(results)
    
    return all_results


if __name__ == "__main__":
    """Run site monitoring with LangGraph AI agents"""
    print("="*70)
    print("🚀 PHARMANET AI AGENT SYSTEM - ASSET MONITORING")
    print("🤖 Powered by AI Agents + Predictive Models")
    print("="*70)
    
    # Monitor all sites
    results = monitor_all_sites()
    
    print("\n" + "="*70)
    print("✅ MONITORING COMPLETE")
    print("="*70)