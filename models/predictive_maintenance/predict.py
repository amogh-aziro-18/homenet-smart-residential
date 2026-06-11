import pandas as pd
import numpy as np
import pickle
import json
import os
from datetime import datetime, timedelta
from typing import Any, Dict, Optional

PUMPS_APPEND_PATH = "data/realtime/pumps_append.csv"
MODEL_TO_SIM_PUMP = {
    "PUMP_BLD_001_01": "P001",
    "PUMP_BLD_001_02": "P002",
    "PUMP_BLD_002_01": "C001",
    "PUMP_BLD_002_02": "P003",
}


def _score_to_risk_level(score: float) -> str:
    if score >= 0.8:
        return "CRITICAL"
    if score >= 0.6:
        return "HIGH"
    if score >= 0.3:
        return "MEDIUM"
    return "LOW"


def live_telemetry_risk_score(
    vibration_mm_s: Optional[float] = None,
    temperature_celsius: Optional[float] = None,
    health: Optional[float] = None,
) -> float:
    """Deterministic live risk 0–1 from MQTT/simulator telemetry."""
    if vibration_mm_s is None or temperature_celsius is None:
        return 0.0
    vib = float(vibration_mm_s)
    temp = float(temperature_celsius)
    score = 0.0
    if vib > 11 or temp > 80:
        score = max(score, 0.92)
    elif vib > 8 or temp > 65:
        score = max(score, 0.72)
    elif vib > 6 or temp > 60:
        score = max(score, 0.45)
    elif vib > 4.5 or temp > 55:
        score = max(score, 0.22)
    if health is not None:
        h = float(health)
        if h < 0.45:
            score = max(score, 0.88)
        elif h < 0.6:
            score = max(score, 0.62)
        elif h < 0.75:
            score = max(score, 0.35)
    return min(1.0, score)


def _engineer_pump_features(pump_data: pd.DataFrame) -> pd.DataFrame:
    pump_data = pump_data.sort_values("timestamp").copy()
    pump_data["vibration_rolling_mean_24h"] = pump_data["vibration_mm_s"].rolling(
        48, min_periods=1
    ).mean()
    pump_data["vibration_rolling_std_24h"] = pump_data["vibration_mm_s"].rolling(
        48, min_periods=1
    ).std()
    pump_data["vibration_rolling_max_24h"] = pump_data["vibration_mm_s"].rolling(
        48, min_periods=1
    ).max()
    pump_data["temp_rolling_mean_24h"] = pump_data["temperature_celsius"].rolling(
        48, min_periods=1
    ).mean()
    pump_data["temp_rolling_std_24h"] = pump_data["temperature_celsius"].rolling(
        48, min_periods=1
    ).std()
    pump_data["temp_rolling_max_24h"] = pump_data["temperature_celsius"].rolling(
        48, min_periods=1
    ).max()
    pump_data["current_rolling_mean_24h"] = pump_data["current_amps"].rolling(
        48, min_periods=1
    ).mean()
    pump_data["current_rolling_std_24h"] = pump_data["current_amps"].rolling(
        48, min_periods=1
    ).std()
    pump_data["vibration_change"] = pump_data["vibration_mm_s"].diff().fillna(0)
    pump_data["temp_change"] = pump_data["temperature_celsius"].diff().fillna(0)
    pump_data["vibration_lag_12h"] = pump_data["vibration_mm_s"].shift(24).fillna(
        pump_data["vibration_mm_s"]
    )
    pump_data["temp_lag_12h"] = pump_data["temperature_celsius"].shift(24).fillna(
        pump_data["temperature_celsius"]
    )
    pump_data["vib_temp_interaction"] = (
        pump_data["vibration_mm_s"] * pump_data["temperature_celsius"]
    )
    pump_data["vibration_above_threshold"] = (pump_data["vibration_mm_s"] > 6).astype(
        int
    )
    pump_data["temp_above_threshold"] = (pump_data["temperature_celsius"] > 60).astype(
        int
    )
    return pump_data


def _signals_for_row(latest: pd.Series) -> list:
    signals = []
    if latest["vibration_mm_s"] > 8:
        signals.append(
            f"⚠️ Vibration very high: {latest['vibration_mm_s']:.1f} mm/s (threshold: 6.0)"
        )
    elif latest["vibration_mm_s"] > 6:
        signals.append(
            f"⚠️ Vibration elevated: {latest['vibration_mm_s']:.1f} mm/s (threshold: 6.0)"
        )
    if latest["temperature_celsius"] > 65:
        signals.append(
            f"🔥 Temperature very high: {latest['temperature_celsius']:.1f}°C (threshold: 60.0)"
        )
    elif latest["temperature_celsius"] > 60:
        signals.append(
            f"🔥 Temperature elevated: {latest['temperature_celsius']:.1f}°C (threshold: 60.0)"
        )
    if latest.get("vibration_change", 0) > 1:
        signals.append(
            f"📈 Rapid vibration increase: +{latest['vibration_change']:.2f} mm/s"
        )
    if latest.get("temp_change", 0) > 3:
        signals.append(
            f"📈 Rapid temperature increase: +{latest['temp_change']:.1f}°C"
        )
    if latest["current_amps"] > 11:
        signals.append(f"⚡ Current high: {latest['current_amps']:.2f} A")
    if not signals:
        signals.append("✅ Live telemetry within normal operating bands")
    return signals


def _load_realtime_append_tail(asset_id: str, tail_rows: int = 96) -> Optional[pd.DataFrame]:
    sim_id = MODEL_TO_SIM_PUMP.get(asset_id)
    if not sim_id or not os.path.exists(PUMPS_APPEND_PATH):
        return None
    try:
        df = pd.read_csv(PUMPS_APPEND_PATH)
        if df.empty or "pump_id" not in df.columns:
            return None
        sub = df[df["pump_id"].astype(str) == sim_id].tail(tail_rows).copy()
        if sub.empty:
            return None
        sub["pump_id"] = asset_id
        if "timestamp" in sub.columns:
            sub["timestamp"] = pd.to_datetime(sub["timestamp"], errors="coerce")
        return sub
    except Exception:
        return None


def predict_failure_risk(
    asset_id: str,
    horizon_hours: int = 48,
    timestamp=None,
    live_metrics: Optional[Dict[str, Any]] = None,
) -> dict:
    """
    Predict asset failure risk for the next horizon.

    When live_metrics is provided (MQTT/simulator), features are computed from
    historical CSV tail plus the live reading so risk tracks the floor.
    """
    model_path = "models/predictive_maintenance/artifacts/model.pkl"
    scaler_path = "models/predictive_maintenance/artifacts/scaler.pkl"
    metadata_path = "models/predictive_maintenance/artifacts/metadata.json"

    if not os.path.exists(model_path):
        return {
            "asset_id": asset_id,
            "horizon_hours": horizon_hours,
            "risk_score": 0.0,
            "risk_level": "UNKNOWN",
            "signals": ["Model not trained yet"],
        }

    with open(model_path, "rb") as f:
        model = pickle.load(f)

    with open(scaler_path, "rb") as f:
        scaler = pickle.load(f)

    with open(metadata_path, "r") as f:
        metadata = json.load(f)

    feature_cols = metadata["features"]

    data_path = "data/samples/water_pumps.csv"
    df_pumps = pd.read_csv(data_path)
    df_pumps["timestamp"] = pd.to_datetime(df_pumps["timestamp"])

    pump_data = df_pumps[df_pumps["pump_id"] == asset_id].copy()

    if len(pump_data) == 0:
        return {
            "asset_id": asset_id,
            "horizon_hours": horizon_hours,
            "risk_score": 0.0,
            "risk_level": "UNKNOWN",
            "signals": [f"Pump '{asset_id}' not found in data"],
        }

    pump_data = pump_data.sort_values("timestamp")
    append_tail: Optional[pd.DataFrame] = _load_realtime_append_tail(asset_id)
    if append_tail is not None and len(append_tail) > 0:
        pump_data = pd.concat([pump_data, append_tail], ignore_index=True)
        pump_data = pump_data.sort_values("timestamp")

    if live_metrics:
        base = pump_data.iloc[-1].copy()
        for field in (
            "vibration_mm_s",
            "temperature_celsius",
            "current_amps",
            "flow_rate_lpm",
            "pressure_psi",
        ):
            if live_metrics.get(field) is not None:
                try:
                    base[field] = float(live_metrics[field])
                except (TypeError, ValueError):
                    pass
        if live_metrics.get("status"):
            base["status"] = str(live_metrics["status"])
        base["timestamp"] = pd.Timestamp.utcnow().tz_localize(None)
        pump_data = pd.concat([pump_data, pd.DataFrame([base])], ignore_index=True)

    pump_data = _engineer_pump_features(pump_data)

    use_live_tail = live_metrics is not None

    if timestamp is None:
        if use_live_tail:
            latest = pump_data.iloc[-1]
        else:
            failed_readings = pump_data[pump_data["status"] == "failed"]
            if len(failed_readings) > 0:
                failure_time = failed_readings.iloc[0]["timestamp"]
                target_time = failure_time - timedelta(hours=48)
                idx = (pump_data["timestamp"] - target_time).abs().idxmin()
                latest = pump_data.loc[idx]
            else:
                latest = pump_data.iloc[-1]
    else:
        idx = (pump_data["timestamp"] - pd.to_datetime(timestamp)).abs().idxmin()
        latest = pump_data.loc[idx]

    X = latest[feature_cols].values.reshape(1, -1)
    X_df = pd.DataFrame(X, columns=feature_cols)
    X_scaled = scaler.transform(X_df)

    model_prob = float(model.predict_proba(X_scaled)[0][1])
    risk_level = _score_to_risk_level(model_prob)

    live_score = None
    if live_metrics:
        live_score = live_telemetry_risk_score(
            live_metrics.get("vibration_mm_s"),
            live_metrics.get("temperature_celsius"),
            live_metrics.get("health"),
        )
        # Live IoT telemetry is primary; model probability remains contextual baseline.
        risk_prob = min(1.0, live_score * 0.75 + model_prob * 0.25)
        risk_level = _score_to_risk_level(risk_prob)
    else:
        risk_prob = model_prob

    signals = _signals_for_row(latest)

    return {
        "asset_id": asset_id,
        "timestamp": str(latest["timestamp"]),
        "horizon_hours": horizon_hours,
        "risk_score": round(float(risk_prob), 3),
        "risk_level": risk_level,
        "model_risk_score": round(float(model_prob), 3),
        "live_risk_score": round(float(live_score), 3) if live_score is not None else None,
        "data_source": (
            "live+append+model"
            if live_metrics and append_tail is not None
            else "live+model"
            if live_metrics
            else "append+model"
            if append_tail is not None
            else "historical_csv"
        ),
        "signals": signals,
        "current_metrics": {
            "vibration": round(float(latest["vibration_mm_s"]), 2),
            "temperature": round(float(latest["temperature_celsius"]), 1),
            "current": round(float(latest["current_amps"]), 2),
            "flow_rate": round(float(latest["flow_rate_lpm"]), 1),
            "pressure": round(float(latest["pressure_psi"]), 1),
            "status": latest["status"],
        },
    }


if __name__ == "__main__":
    print("=" * 70)
    print("PREDICTIVE MAINTENANCE - RISK PREDICTIONS")
    print("=" * 70)

    pumps = [
        "PUMP_BLD_001_01",
        "PUMP_BLD_001_02",
        "PUMP_BLD_002_01",
        "PUMP_BLD_002_02",
    ]

    for pump_id in pumps:
        print(f"\n{'=' * 70}")
        print(f"🔧 Pump: {pump_id}")
        print("=" * 70)

        result = predict_failure_risk(pump_id, horizon_hours=48)

        print(f"📅 Prediction Time: {result['timestamp']}")
        print(f"📊 Risk Score: {result['risk_score']:.3f}")
        print(f"🎯 Risk Level: {result['risk_level']}")

        print("\n📈 Current Metrics:")
        metrics = result["current_metrics"]
        print(f"   Status:      {metrics['status']}")
        print(f"   Vibration:   {metrics['vibration']} mm/s")
        print(f"   Temperature: {metrics['temperature']}°C")

        print("\n🚨 Warning Signals:")
        for signal in result["signals"]:
            print(f"   {signal}")

    print("\n" + "=" * 70)
    print("✅ PREDICTION TEST COMPLETE!")
    print("=" * 70)
