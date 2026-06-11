from __future__ import annotations

import os
import time
from typing import Any, Dict, List, Optional

import pandas as pd

CONFIG = {
    # Display / ops bands: blue (NORMAL) only above 50%; 30% is LOW (amber), not normal.
    "tank_low": 50,
    "tank_critical": 20,
    "vibration_high": 10,
    "temperature_high": 70,
    "pressure_low": 30,
}


def derive_level_state(level_pct: float) -> str:
    """Shared tank band: CRITICAL <=20%, LOW <=50%, NORMAL >50% (blue)."""
    pct = float(level_pct)
    if pct <= CONFIG["tank_critical"]:
        return "CRITICAL"
    if pct <= CONFIG["tank_low"]:
        return "LOW"
    return "NORMAL"


# Shared live telemetry thresholds (orchestrator + asset service)
TELEMETRY_VIB_CRITICAL = 11.0
TELEMETRY_TEMP_CRITICAL = 80.0
TELEMETRY_VIB_HIGH = 8.0
TELEMETRY_TEMP_HIGH = 65.0


def _float_or_none(value: Any) -> Optional[float]:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def pump_insight_status(vib: Optional[float], temp: Optional[float]) -> str:
    if vib is None or temp is None:
        return "NO_DATA"
    if vib > TELEMETRY_VIB_CRITICAL or temp > TELEMETRY_TEMP_CRITICAL:
        return "CRITICAL"
    if vib > TELEMETRY_VIB_HIGH or temp > TELEMETRY_TEMP_HIGH:
        return "HIGH"
    return "NORMAL"


def pump_telemetry_severity(pump: Dict[str, Any]) -> int:
    vib = _float_or_none(pump.get("vibration_mm_s"))
    temp = _float_or_none(pump.get("temperature_celsius"))
    if vib is None and temp is None:
        return 0
    if (vib is not None and vib > TELEMETRY_VIB_CRITICAL) or (
        temp is not None and temp > TELEMETRY_TEMP_CRITICAL
    ):
        return 3
    if (vib is not None and vib > TELEMETRY_VIB_HIGH) or (
        temp is not None and temp > TELEMETRY_TEMP_HIGH
    ):
        return 2
    return 1


def _telemetry_age_seconds(timestamp: Any) -> Optional[float]:
    if timestamp is None:
        return None
    try:
        ts = pd.to_datetime(timestamp, utc=True)
        return max(0.0, (pd.Timestamp.now(tz="UTC") - ts).total_seconds())
    except Exception:
        return None


def compute_site_live_status(
    tanks: List[Dict[str, Any]],
    pumps: List[Dict[str, Any]],
    *,
    stale_after_seconds: float = 15.0,
) -> Dict[str, Any]:
    ages: List[float] = []
    for row in tanks or []:
        age = row.get("telemetry_age_seconds")
        if age is not None:
            ages.append(float(age))
    for row in pumps or []:
        age = row.get("telemetry_age_seconds")
        if age is not None:
            ages.append(float(age))

    if not tanks and not pumps:
        return {
            "status": "stale",
            "max_age_seconds": None,
            "message": "No live MQTT telemetry — start simulator",
        }

    max_age = max(ages) if ages else 9999.0
    if max_age > stale_after_seconds:
        return {
            "status": "stale",
            "max_age_seconds": round(max_age, 1),
            "message": "Live feed stale — restart simulator",
        }
    return {
        "status": "ok",
        "max_age_seconds": round(max_age, 1),
        "message": "Live",
    }


def _pump_severity_sort_key(pump: Dict[str, Any]) -> tuple:
    return (
        pump_telemetry_severity(pump),
        _float_or_none(pump.get("vibration_mm_s")) or 0.0,
        str(pump.get("pump_id", "")),
    )


# -------- REAL-TIME STATE (MQTT) --------
latest_state: Dict[str, Any] = {
    "pumps": {},
    "tanks": {},
    "consumption": {},
}


def update_pump(data: Dict[str, Any]) -> None:
    print(f"[MQTT] update_pump incoming: {data}")
    pid = data.get("pump_id")
    if pid is None:
        pid = "__default__"
    latest_state["pumps"][str(pid)] = data
    print(f"[MQTT] latest_state pumps: {list(latest_state['pumps'].keys())}")


def update_tank(data: Dict[str, Any]) -> None:
    print(f"[MQTT] update_tank incoming: {data}")
    tid = data.get("tank_id")
    if tid is None:
        tid = "__default__"
    latest_state["tanks"][str(tid)] = data
    print(f"[MQTT] latest_state tanks: {list(latest_state['tanks'].keys())}")


def update_consumption(data: Dict[str, Any]) -> None:
    bid = data.get("building_id")
    if bid is None:
        bid = "__default__"
    latest_state["consumption"][str(bid)] = data


def _select_tank_for_building(building_id: str) -> Optional[Dict[str, Any]]:
    tanks = latest_state["tanks"]
    if not tanks:
        return None
    values = list(tanks.values())
    if len(values) == 1:
        return values[0]
    bid = str(building_id)
    filtered = [t for t in values if str(t.get("building_id", "")) == bid]
    if filtered:
        return min(filtered, key=lambda t: float(t.get("level_percentage", 0.0)))
    return min(values, key=lambda t: float(t.get("level_percentage", 0.0)))


def _select_worst_pump_for_building(building_id: str) -> Optional[Dict[str, Any]]:
    """Latest MQTT mode: worst telemetry severity, not lowest pump_id."""
    pumps = latest_state["pumps"]
    if not pumps:
        return None
    values = list(pumps.values())
    if len(values) == 1:
        return values[0]
    bid = str(building_id)
    filtered = [p for p in values if str(p.get("building_id", "")) == bid]
    pool = filtered if filtered else values
    return max(pool, key=_pump_severity_sort_key)

def _get_all_tanks_for_building(building_id: str):
    tanks = latest_state["tanks"]
    if not tanks:
        return []
    return list(tanks.values())


def _get_all_pumps_for_building(building_id: str):
    pumps = latest_state["pumps"]
    if not pumps:
        return []
    return list(pumps.values())

class AssetService:
    def __init__(
        self,
        tanks_csv_path: str = "data/samples/water_tanks.csv",
        pumps_csv_path: str = "data/samples/water_pumps.csv",
    ):
        self.tanks_csv_path = tanks_csv_path
        self.pumps_csv_path = pumps_csv_path
        # Keep a stable snapshot within a short window, then advance to next CSV row.
        self._latest_sequence_index: Dict[str, int] = {}
        self._latest_sequence_bucket: Dict[str, int] = {}
        # Same behavior for worst-case mode: stable per window, rotating across windows.
        self._worst_sequence_index: Dict[str, int] = {}
        self._worst_sequence_bucket: Dict[str, int] = {}
    

    def load_tanks(self) -> pd.DataFrame:
        if not os.path.exists(self.tanks_csv_path):
            raise FileNotFoundError(f"Tank CSV not found at: {self.tanks_csv_path}")

        df = pd.read_csv(self.tanks_csv_path)

        if "timestamp" in df.columns:
            df["timestamp"] = pd.to_datetime(df["timestamp"])
        else:
            raise ValueError("water_tanks.csv must have 'timestamp' column")

        return df

    def load_pumps(self) -> pd.DataFrame:
        if not os.path.exists(self.pumps_csv_path):
            raise FileNotFoundError(f"Pump CSV not found at: {self.pumps_csv_path}")

        df = pd.read_csv(self.pumps_csv_path)

        if "timestamp" in df.columns:
            df["timestamp"] = pd.to_datetime(df["timestamp"])
        else:
            raise ValueError("water_pumps.csv must have 'timestamp' column")

        required_cols = {
            "pump_id",
            "building_id",
            "tank_id",
            "status",
            "current_amps",
            "vibration_mm_s",
            "temperature_celsius",
            "flow_rate_lpm",
            "pressure_psi",
        }
        missing = required_cols - set(df.columns)
        if missing:
            raise ValueError(f"water_pumps.csv missing columns: {sorted(missing)}")

        return df

    def list_tanks(self) -> List[Dict[str, Any]]:
        df = self.load_tanks().copy()
        df["timestamp"] = df["timestamp"].astype(str)
        return df.to_dict(orient="records")

    def _derive_level_state(self, level_pct: float) -> str:
        return derive_level_state(level_pct)

    def _format_tank_status(self, building_id: str, row: Dict[str, Any]) -> Dict[str, Any]:
        level_pct = float(row.get("level_percentage", 0.0))
        level_state = self._derive_level_state(level_pct)

        capacity = float(row.get("capacity_liters", 5000))
        current_level = round((level_pct / 100.0) * capacity, 1)

        return {
            "status": "ok",
            "building_id": building_id,
            "tank_id": row.get("tank_id"),
            "timestamp": str(row.get("timestamp")),
            "capacity_liters": capacity,
            "current_level_liters": current_level,
            "level_percentage": level_pct,
            "level_state": level_state,
            "type": row.get("type"),
        }

    def _derive_pump_signals(self, row: Dict[str, Any]) -> Dict[str, bool]:
        vibration = float(row.get("vibration_mm_s", 0.0))
        temperature = float(row.get("temperature_celsius", 0.0))
        pressure = float(row.get("pressure_psi", 0.0))
        flow = float(row.get("flow_rate_lpm", 0.0))

        return {
            "high_vibration": vibration > CONFIG["vibration_high"],
            "high_temperature": temperature > CONFIG["temperature_high"],
            "low_pressure": pressure < CONFIG["pressure_low"],
            "low_flow": flow < 120.0,
        }

    def _pump_risk_proxy(self, row: Dict[str, Any]) -> int:
        signals = self._derive_pump_signals(row)
        score = 0
        if signals["high_vibration"]:
            score += 2
        if signals["high_temperature"]:
            score += 2
        if signals["low_pressure"]:
            score += 1
        if signals["low_flow"]:
            score += 1
        if str(row.get("status", "")).lower() != "running":
            score += 1
        return score

    def _derive_pump_condition(self, risk_score: int) -> str:
        if risk_score >= 5:
            return "CRITICAL"
        if risk_score >= 3:
            return "HIGH"
        if risk_score >= 1:
            return "MEDIUM"
        return "LOW"

    def _pick_rotating_row(
        self,
        *,
        sub: pd.DataFrame,
        bucket_seconds: int = 3,
    ) -> Dict[str, Any]:
        """
        Pick one row from an already-ranked dataframe by rotating every time bucket.
        This guarantees:
        - cross-tab consistency within a bucket
        - different CSV record across buckets (data-driven, not hardcoded)
        """
        if sub.empty:
            return {}

        # Stateless rotation: changes with time bucket even across service re-instantiation.
        bucket = int(time.time() // bucket_seconds)
        idx = bucket % len(sub)
        return sub.iloc[idx].to_dict()

    def _format_pump_status(self, building_id: str, row: Dict[str, Any]) -> Dict[str, Any]:
        signals = self._derive_pump_signals(row)
        proxy_score = self._pump_risk_proxy(row)

        return {
            "status": "ok",
            "building_id": building_id,
            "pump_id": row.get("pump_id"),
            "tank_id": row.get("tank_id"),
            "timestamp": str(row.get("timestamp")),
            "operating_state": row.get("status"),
            "telemetry": {
                "current_amps": float(row.get("current_amps", 0.0)),
                "vibration_mm_s": float(row.get("vibration_mm_s", 0.0)),
                "temperature_celsius": float(row.get("temperature_celsius", 0.0)),
                "flow_rate_lpm": float(row.get("flow_rate_lpm", 0.0)),
                "pressure_psi": float(row.get("pressure_psi", 0.0)),
            },
            "signals": signals,
            "condition": self._derive_pump_condition(proxy_score),
            "condition_score": proxy_score,
        }

    def get_latest_tank_status_by_building(self, building_id: str) -> Dict[str, Any]:
        return self.get_tank_status_by_building(building_id=building_id, mode="latest")

    def get_tank_status_by_building(
        self,
        building_id: str,
        mode: str = "latest",  # latest | worst | at_time
        at_time: Optional[str] = None,
    ) -> Dict[str, Any]:
        df = self.load_tanks()

        if "building_id" not in df.columns:
            raise ValueError("water_tanks.csv must have 'building_id' column")

        sub = df[df["building_id"] == building_id].copy()

        if sub.empty:
            return {"status": "not_found", "building_id": building_id}

        if mode == "latest":
            tank = _select_tank_for_building(building_id)
            if tank is not None:
                level = float(tank.get("level_percentage", 0))
                level_state = derive_level_state(level)

                capacity = float(tank.get("capacity_liters") or 5000)

                current_level = tank.get("current_level_liters")
                if current_level is None:
                    current_level = round((level / 100.0) * capacity, 1)

                return {
                    "status": "ok",
                    "building_id": building_id,
                    "tank_id": tank.get("tank_id"),
                    "timestamp": str(tank.get("timestamp")),
                    "capacity_liters": capacity,
                    "current_level_liters": current_level,
                    "level_percentage": level,
                    "level_state": level_state,
                    "type": tank.get("type"),
                }

            # ❌ REMOVE CSV FALLBACK (for now)
            return {"status": "no_data"}

        # fallback to CSV

        if mode == "worst":
            sub_worst = sub[sub["level_percentage"] < 30]
            if sub_worst.empty:
                # No critical rows -> rotate through lowest-level rows.
                ranked = sub.sort_values(["level_percentage", "timestamp"], ascending=[True, False]).reset_index(drop=True)
                pool = ranked.head(min(20, len(ranked))).reset_index(drop=True)
                chosen = self._pick_rotating_row(sub=pool)
            else:
                # Rotate through worst-case rows. If too few rows, broaden pool slightly (<35%)
                # so the UI keeps moving while still showing severe levels.
                ranked = sub_worst.sort_values(["level_percentage", "timestamp"], ascending=[True, False]).reset_index(drop=True)
                if len(ranked) < 5:
                    broadened = sub[sub["level_percentage"] < 35].copy()
                    if not broadened.empty:
                        ranked = broadened.sort_values(["level_percentage", "timestamp"], ascending=[True, False]).reset_index(drop=True)
                pool = ranked.head(min(30, len(ranked))).reset_index(drop=True)
                chosen = self._pick_rotating_row(sub=pool)
            return self._format_tank_status(building_id, chosen)

        if mode == "at_time":
            if not at_time:
                return {
                    "status": "error",
                    "message": "mode='at_time' requires at_time param (ISO datetime string)",
                }

            t = pd.to_datetime(at_time)
            sub["time_diff"] = (sub["timestamp"] - t).abs()
            sub = sub.sort_values("time_diff")
            chosen = sub.iloc[0].to_dict()
            chosen.pop("time_diff", None)

            return self._format_tank_status(building_id, chosen)

        return {
            "status": "error",
            "message": f"Invalid mode: {mode}. Use latest | worst | at_time",
        }

    def get_pump_status_by_building(
        self,
        building_id: str,
        mode: str = "latest",  # latest | worst | at_time
        at_time: Optional[str] = None,
    ) -> Dict[str, Any]:
        df = self.load_pumps()

        sub = df[df["building_id"] == building_id].copy()
        if sub.empty:
            return {"status": "not_found", "building_id": building_id, "asset": "pump"}

        if mode == "latest":
            pump = _select_worst_pump_for_building(building_id)
            if pump is not None:
                return self._format_pump_status(building_id, pump.copy())
            return {"status": "no_data"}

        elif mode == "worst":
            sub = sub.copy()
            sub["risk_proxy"] = sub.apply(lambda r: self._pump_risk_proxy(r.to_dict()), axis=1)
            ranked_all = sub.sort_values(["risk_proxy", "timestamp"], ascending=[False, False]).reset_index(drop=True)
            # Use >=2 so worst-case mode consistently surfaces abnormal pump telemetry.
            severe = ranked_all[ranked_all["risk_proxy"] >= 2].copy()
            if len(severe) >= 3:
                pool = severe.head(min(25, len(severe))).reset_index(drop=True)
            else:
                # If severe rows are sparse, rotate top risky rows to keep telemetry changing.
                pool = ranked_all.head(min(25, len(ranked_all))).reset_index(drop=True)
            chosen = self._pick_rotating_row(sub=pool)
            return self._format_pump_status(building_id, chosen)

        elif mode == "at_time":
            if not at_time:
                return {
                    "status": "error",
                    "message": "mode='at_time' requires at_time param (ISO datetime string)",
                }
            t = pd.to_datetime(at_time)
            sub["time_diff"] = (sub["timestamp"] - t).abs()
            sub = sub.sort_values("time_diff")
            chosen = sub.iloc[0].to_dict()
            return self._format_pump_status(building_id, chosen)

        return {
            "status": "error",
            "message": f"Invalid mode: {mode}. Use latest | worst | at_time",
        }

    def get_system_state(
        self,
        building_id: str,
        mode: str = "latest",
        tank_mode: Optional[str] = None,
        pump_mode: Optional[str] = None,
        at_time: Optional[str] = None,
    ) -> Dict[str, Any]:
        resolved_tank_mode = tank_mode or mode
        resolved_pump_mode = pump_mode or mode

        tank_status = self.get_tank_status_by_building(
            building_id=building_id,
            mode=resolved_tank_mode,
            at_time=at_time,
        )
        pump_status = self.get_pump_status_by_building(
            building_id=building_id,
            mode=resolved_pump_mode,
            at_time=at_time,
        )

        all_tanks = _get_all_tanks_for_building(building_id)
        all_pumps = _get_all_pumps_for_building(building_id)

        formatted_tanks = []
        for t in all_tanks:
            level = float(t.get("level_percentage", 0))
            capacity = float(t.get("capacity_liters") or 5000)
            level_state = derive_level_state(level)

            formatted_tanks.append(
                {
                    "tank_id": t.get("tank_id"),
                    "level_percentage": level,
                    "level_state": level_state,
                    "timestamp": t.get("timestamp"),
                    "telemetry_age_seconds": _telemetry_age_seconds(t.get("timestamp")),
                    "type": t.get("type"),
                }
            )

        formatted_pumps = []
        for p in all_pumps:
            pump_entry: Dict[str, Any] = {
                "pump_id": p.get("pump_id"),
                "tank_id": p.get("tank_id"),
                "status": p.get("status"),
                "timestamp": p.get("timestamp"),
            }
            for key in (
                "vibration_mm_s",
                "temperature_celsius",
                "pressure_psi",
                "flow_rate_lpm",
                "current_amps",
                "health",
            ):
                if key in p and p.get(key) is not None:
                    pump_entry[key] = p.get(key)
            pump_entry["telemetry_age_seconds"] = _telemetry_age_seconds(
                p.get("timestamp")
            )
            formatted_pumps.append(pump_entry)

        site_live = compute_site_live_status(formatted_tanks, formatted_pumps)
        now_iso = pd.Timestamp.utcnow().isoformat()
        return {
            "building_id": building_id,
            "mode": mode,
            "view_modes": {
                "tank": resolved_tank_mode,
                "pump": resolved_pump_mode,
            },
            "at_time": at_time,
            "timestamp": now_iso,
            "site_live_status": site_live,
            "assets": {
                "water": {
                    "tank": tank_status,
                    "pump": pump_status,
                    "tanks": formatted_tanks, # NEW
                    "pumps": formatted_pumps, # NEW
                }
            },
            # Backward compatibility for current UI consumers.
            "tank_status": tank_status,
            "pump_status": pump_status,
        }


def format_pump_status_for_building(building_id: str, row: Dict[str, Any]) -> Dict[str, Any]:
    """Format MQTT pump row for supervisor / maintenance consumers."""
    return AssetService()._format_pump_status(building_id, row)
