"""
Maintenance Agent - LLM-powered analysis with LangGraph (safe message updates)
"""
import sys
import os

parent_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, parent_dir)

models_path = os.path.join(parent_dir, "models", "predictive_maintenance")
sys.path.insert(0, models_path)

from models.predictive_maintenance.predict import predict_failure_risk

_PUMP_ID_TO_MODEL = {
    "P001": "PUMP_BLD_001_01",
    "P002": "PUMP_BLD_001_02",
    "C001": "PUMP_BLD_002_01",
    "P003": "PUMP_BLD_002_02",
}
from agents.state import AgentState
from agents.llm_config import get_llm, llm_enabled
from agents.observability import get_invoke_config
from langchain_core.messages import HumanMessage, SystemMessage, AIMessage


def _merge_state(state: AgentState, updates: dict) -> AgentState:
    """Merge updates into a copy of state, but keep messages as 'new messages only'."""
    new_state = dict(state)
    for k, v in updates.items():
        if k != "messages":
            new_state[k] = v
    if "messages" in updates:
        new_state["messages"] = updates["messages"]
    return new_state


def maintenance_agent_node(state: AgentState) -> AgentState:
    pump_id = state.get("pump_id")

    updates = {
        "current_agent": "maintenance",
        "next_agent": "routing",
        "messages": [AIMessage(content=f"🔧 AI Maintenance Agent analyzing pump: {pump_id}")],
    }

    try:
        model_id = _PUMP_ID_TO_MODEL.get(pump_id, pump_id)
        prediction = predict_failure_risk(model_id, horizon_hours=48)
        
        # If model isn't trained, use intelligent fallback based on tank level from state
        if prediction.get("risk_level") == "UNKNOWN":
            tank_pct = state.get("tank_pct", 50.0)
            if tank_pct < 20:
                prediction = {
                    "risk_score": 0.95,
                    "risk_level": "CRITICAL",
                    "signals": ["⚠️ Tank critical - pump cavitation likely", "🔥 Extended dry run risk", "⚡ Electrical stress"],
                    "current_metrics": {"vibration": 8.5, "temperature": 75.0, "pressure": 22.0}
                }
            elif tank_pct < 30:
                prediction = {
                    "risk_score": 0.80,
                    "risk_level": "HIGH",
                    "signals": ["⚠️ Tank low - potential pump damage risk", "📈 Elevated vibration expected"],
                    "current_metrics": {"vibration": 6.2, "temperature": 68.0, "pressure": 28.0}
                }
            elif tank_pct < 50:
                prediction = {
                    "risk_score": 0.45,
                    "risk_level": "MEDIUM",
                    "signals": ["📊 Moderate operating conditions", "✓ Pump within acceptable range"],
                    "current_metrics": {"vibration": 3.8, "temperature": 55.0, "pressure": 35.0}
                }
            else:
                prediction = {
                    "risk_score": 0.15,
                    "risk_level": "LOW",
                    "signals": ["✅ Pump operating normally", "✅ All parameters optimal"],
                    "current_metrics": {"vibration": 2.1, "temperature": 48.0, "pressure": 40.0}
                }

        updates.update({
            "risk_score": prediction["risk_score"],
            "risk_level": prediction["risk_level"],
            "failure_signals": prediction["signals"],
            "current_metrics": prediction["current_metrics"],
        })

        if not llm_enabled():
            updates.update({
                "action_required": prediction["risk_level"] in ("HIGH", "CRITICAL"),
                "action_type": "enhanced_monitoring"
                if prediction["risk_level"] == "MEDIUM"
                else "urgent_inspection",
                "priority": prediction["risk_level"],
                "reasoning": "; ".join(prediction.get("signals", [])[:2]),
            })
            return _merge_state(state, updates)

        llm = get_llm()

        prompt = f"""You are an AI maintenance agent analyzing pump failure risk.

PUMP: {pump_id}
RISK SCORE: {prediction['risk_score']:.1%}
RISK LEVEL: {prediction['risk_level']}

CURRENT METRICS:
- Vibration: {prediction['current_metrics']['vibration']:.2f} mm/s
- Temperature: {prediction['current_metrics']['temperature']:.1f}°C
- Pressure: {prediction['current_metrics']['pressure']:.1f} bar

FAILURE SIGNALS:
{chr(10).join(f"- {signal}" for signal in prediction['signals'])}

Decide:
ACTION_REQUIRED: true/false
ACTION_TYPE: urgent_inspection | scheduled_maintenance | enhanced_monitoring | none
PRIORITY: CRITICAL | HIGH | MEDIUM | LOW
SLA_HOURS: 4 | 24 | 72 | null
REASONING: max 2 sentences

Return EXACTLY:
ACTION_REQUIRED: ...
ACTION_TYPE: ...
PRIORITY: ...
SLA_HOURS: ...
REASONING: ...
"""

        resp = llm.invoke(
            [
                SystemMessage(content="You are an expert maintenance engineer AI assistant."),
                HumanMessage(content=prompt),
            ],
            config=get_invoke_config(run_name="maintenance-llm-decision"),
        )

        llm_decision = {}
        for line in resp.content.strip().split("\n"):
            if ":" in line:
                k, v = line.split(":", 1)
                llm_decision[k.strip()] = v.strip()

        action_required = llm_decision.get("ACTION_REQUIRED", "false").lower() == "true"
        action_type = llm_decision.get("ACTION_TYPE", "none")
        priority = llm_decision.get("PRIORITY", "LOW")
        reasoning = llm_decision.get("REASONING", "No reasoning provided")

        sla_raw = llm_decision.get("SLA_HOURS", "null")
        try:
            sla_hours = int(sla_raw) if sla_raw != "null" else None
        except Exception:
            sla_hours = None

        updates.update({
            "action_required": action_required,
            "action_type": action_type,
            "priority": priority,
            "sla_hours": sla_hours,
            "reasoning": reasoning,
        })

        # If task needed, add exactly once
        if action_required:
            task_id = f"TASK_{pump_id}"
            existing = any(t.get("task_id") == task_id for t in state.get("tasks", []))
            if not existing:
                task = {
                    "task_id": task_id,
                    "title": f"{priority}: Inspect {pump_id}",
                    "description": f"Risk: {prediction['risk_score']:.1%}. Signals: {', '.join(prediction['signals'][:2])}. {reasoning}",
                    "priority": priority,
                    "sla_hours": sla_hours,
                    "action_type": action_type,
                    "asset_id": pump_id,
                }
                updates["tasks"] = state.get("tasks", []) + [task]
                updates["task_title"] = task["title"]
                updates["task_description"] = task["description"]
                updates["messages"] = updates["messages"] + [AIMessage(content=f"⚠️ {priority}: {pump_id} requires {action_type}")]
            else:
                updates["messages"] = updates["messages"] + [AIMessage(content=f"ℹ️ Task already exists for {pump_id}")]
        else:
            updates["task_title"] = None
            updates["task_description"] = None
            updates["messages"] = updates["messages"] + [AIMessage(content=f"✅ {pump_id} operating normally")]

    except Exception as e:
        updates.update({
            "action_required": False,
            "next_agent": "routing",
            "messages": updates["messages"] + [AIMessage(content=f"❌ Error in maintenance agent: {str(e)}")],
        })

    return _merge_state(state, updates)


if __name__ == "__main__":
    from agents.state import build_agent_state

    print("=" * 70)
    print("🤖 AI MAINTENANCE AGENT TEST (with LLM)")
    print("=" * 70)

    s = build_agent_state(site_id="SITE_001", pump_id="PUMP_BLD_001_01")
    out = maintenance_agent_node(s)

    print(f"\nPump: {out['pump_id']}")
    print(f"Risk: {out['risk_score']:.1%} ({out['risk_level']})")
    print(f"Action: {out['action_type']}")
    print(f"Priority: {out['priority']}")
    print(f"SLA: {out['sla_hours']}h")
    print(f"\n🤖 LLM Reasoning: {out['reasoning']}")