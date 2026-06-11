import time
import random
import json
import csv
import os
import math
from datetime import datetime
import paho.mqtt.client as mqtt

BROKER = "broker.hivemq.com"
PORT = 1883

client = mqtt.Client()
client.connect(BROKER, PORT)

TANKS = [
    {"tank_id": "T001", "type": "PW"},
    {"tank_id": "T002", "type": "WFI"},
    {"tank_id": "T003", "type": "SOLVENT"},
    {"tank_id": "T004", "type": "NITROGEN"},
]

TANK_ID_TO_TYPE = {cfg["tank_id"]: cfg["type"] for cfg in TANKS}

PUMPS = [
    {"pump_id": "P001"},
    {"pump_id": "P002"},
    {"pump_id": "C001"},
    {"pump_id": "P003"},
]

tank_levels = {
    "T001": 74.0,
    "T002": 66.0,
    "T003": 36.0,
    "T004": 26.0,
}

PUMP_TANK_MAP = {
    "P001": "T001",
    "P002": "T002",
    "P003": "T003",
    "C001": "T004",
}

# Per-tank PLC personality: unique bands, phase, drift (visible movement every 3s)
TANK_SIM_CONFIG = {
    "T001": {
        "min_pct": 62.0,
        "max_pct": 84.0,
        "drain_bias": 0.85,
        "refill_bias": 1.1,
        "phase": 0.0,
        "wave_amp": 1.65,
    },
    "T002": {
        "min_pct": 58.0,
        "max_pct": 80.0,
        "drain_bias": 0.65,
        "refill_bias": 1.25,
        "phase": 1.7,
        "wave_amp": 1.85,
    },
    "T003": {
        "min_pct": 15.0,
        "max_pct": 46.0,
        "drain_bias": 1.35,
        "refill_bias": 0.9,
        "phase": 3.1,
        "wave_amp": 1.6,
    },
    "T004": {
        "min_pct": 18.0,
        "max_pct": 49.0,
        "drain_bias": 1.05,
        "refill_bias": 1.0,
        "phase": 4.8,
        "wave_amp": 1.3,
    },
}

sim_tick = 0
pump_cycle = 0

# Pump health follows linked tank: T001/T002 → P001/P002 normal; T003 → P003; T004 Nitrogen → C001 compressor
def _pump_profile_for_tank_pct(tank_pct: float) -> dict:
    if tank_pct > 50:
        return {"target": 0.96, "floor": 0.88, "decay": 0.003, "recover": 0.006}
    if tank_pct > 20:
        return {"target": 0.82, "floor": 0.60, "decay": 0.010, "recover": 0.0}
    return {"target": 0.56, "floor": 0.36, "decay": 0.014, "recover": 0.0}


pump_health = {
    "P001": 0.96,
    "P002": 0.95,
    "P003": 0.80,
    "C001": 0.55,
}

HISTORY_FILE = "data/realtime/consumption_history.csv"
PUMPS_APPEND_FILE = "data/realtime/pumps_append.csv"
os.makedirs("data/realtime", exist_ok=True)

PUMP_CSV_COLUMNS = [
    "pump_id",
    "building_id",
    "tank_id",
    "timestamp",
    "status",
    "current_amps",
    "vibration_mm_s",
    "temperature_celsius",
    "flow_rate_lpm",
    "pressure_psi",
    "health",
]


def now():
    return datetime.utcnow().isoformat() + "Z"


def append_history(value):
    file_exists = os.path.exists(HISTORY_FILE)

    with open(HISTORY_FILE, "a", newline="") as f:
        writer = csv.writer(f)

        if not file_exists:
            writer.writerow(["timestamp", "consumption_liters"])

        writer.writerow([now(), value])


def append_tank_history(tank_id, level_pct, consumption):
    file_path = f"data/realtime/{tank_id}.csv"
    file_exists = os.path.exists(file_path)

    with open(file_path, "a", newline="") as f:
        writer = csv.writer(f)

        if not file_exists:
            writer.writerow(["timestamp", "level_percentage", "consumption_liters"])

        writer.writerow([now(), level_pct, consumption])


def append_pump_history(pump_payload):
    file_exists = os.path.exists(PUMPS_APPEND_FILE)

    with open(PUMPS_APPEND_FILE, "a", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=PUMP_CSV_COLUMNS, extrasaction="ignore")

        if not file_exists:
            writer.writeheader()

        row = {col: pump_payload.get(col, "") for col in PUMP_CSV_COLUMNS}
        writer.writerow(row)


def generate_pump(pump_id, tank_id):
    global pump_cycle
    pump_cycle += 1

    tank_pct = float(tank_levels.get(tank_id, 70.0))
    profile = _pump_profile_for_tank_pct(tank_pct)
    prev = float(pump_health.get(pump_id, profile["target"]))
    if tank_pct > 50:
        health = min(profile["target"], prev + profile["recover"])
        health = max(profile["floor"], health - profile["decay"] * 0.35)
    else:
        health = max(profile["floor"], prev - profile["decay"])
    pump_health[pump_id] = health

    degrade = 1.0 - health

    # Healthy pumps stay in low vib/temp band; stressed pump drifts higher
    vib = 2.2 + degrade * 10.0 + random.uniform(-0.25, 0.25)
    temp = 44.0 + degrade * 32.0 + random.uniform(-0.8, 0.8)
    pressure = max(1.0, 55.0 - degrade * 28.0 + random.uniform(-2.0, 2.0))
    flow = max(80.0, 180.0 - degrade * 85.0 + random.uniform(-5.0, 5.0))
    current = 6.0 + degrade * 5.5 + random.uniform(-0.4, 0.4)

    if health < 0.48:
        status = "critical"
    elif health < 0.78:
        status = "warning"
    else:
        status = "running"

    vib = min(18.0, max(0.5, vib))
    temp = min(95.0, max(35.0, temp))

    return {
        "timestamp": now(),
        "pump_id": pump_id,
        "building_id": "BLD_001",
        "tank_id": tank_id,
        "status": status,
        "health": round(health, 3),
        "current_amps": round(current, 2),
        "vibration_mm_s": round(vib, 2),
        "temperature_celsius": round(temp, 2),
        "flow_rate_lpm": round(flow, 2),
        "pressure_psi": round(pressure, 2),
    }


def _drain_scale_for_type(tank_type: str) -> float:
    if tank_type == "PW":
        return 0.8
    if tank_type == "WFI":
        return 0.6
    if tank_type == "SOLVENT":
        return 1.2
    if tank_type == "NITROGEN":
        return 0.5
    return 1.0


def generate_tank(tank_id):
    global sim_tick
    sim_tick += 1

    cfg = TANK_SIM_CONFIG.get(tank_id, TANK_SIM_CONFIG["T001"])
    level = float(tank_levels[tank_id])
    tank_type = TANK_ID_TO_TYPE.get(tank_id, "PW")
    sc = _drain_scale_for_type(tank_type)

    tick = sim_tick + int(cfg["phase"] * 10)
    wave = math.sin(tick * 0.35) * float(cfg["wave_amp"])
    jitter = random.uniform(-0.45, 0.45)

    if level > (cfg["max_pct"] - 5):
        delta = -random.uniform(0.55, 1.35) * sc * float(cfg["drain_bias"])
    elif level > 50:
        delta = -random.uniform(0.35, 0.95) * sc * float(cfg["drain_bias"])
    elif level < (cfg["min_pct"] + 4):
        delta = random.uniform(1.2, 2.8) * float(cfg["refill_bias"])
    else:
        delta = random.uniform(-0.9, 0.9)

    level = level + delta + wave + jitter
    level = max(float(cfg["min_pct"]), min(float(cfg["max_pct"]), level))
    level = round(level, 2)
    tank_levels[tank_id] = level

    return {
        "timestamp": now(),
        "tank_id": tank_id,
        "building_id": "BLD_001",
        "type": tank_type,
        "capacity_liters": 5000,
        "current_level_liters": round(level * 50, 2),
        "level_percentage": level,
        "inlet_flow_rate_lpm": round(random.uniform(50, 150), 2),
        "outlet_flow_rate_lpm": round(random.uniform(50, 140), 2),
    }


def generate_consumption():
    val = round(random.uniform(15, 55), 2)
    append_history(val)

    return {
        "timestamp": now(),
        "building_id": "BLD_001",
        "consumption_liters": val,
    }


print("Starting IoT simulator...")

while True:
    print("Publishing multi-asset update...")

    tank_updates = []
    pump_updates = []

    for tank_cfg in TANKS:
        tank = generate_tank(tank_cfg["tank_id"])
        tank_updates.append(tank)
        client.publish("homenet/tank", json.dumps(tank))

    for pump_cfg in PUMPS:
        pump_id = pump_cfg["pump_id"]
        tank_id = PUMP_TANK_MAP[pump_id]
        pump = generate_pump(pump_id, tank_id)
        pump_updates.append(pump)
        client.publish("homenet/pump", json.dumps(pump))
        append_pump_history(pump)

    cons = generate_consumption()
    for tank in tank_updates:
        append_tank_history(
            tank_id=tank["tank_id"],
            level_pct=tank["level_percentage"],
            consumption=cons["consumption_liters"],
        )
    client.publish("homenet/consumption", json.dumps(cons))

    tank_log = ", ".join(
        f"{t['tank_id']}={t['level_percentage']:.2f}%"
        for t in tank_updates
    )
    pump_log = ", ".join(
        f"{p['pump_id']}->{p['tank_id']}:{p['status']}"
        for p in pump_updates
    )
    print(f"Published | Tanks: {tank_log} | Pumps: {pump_log}")

    time.sleep(3)
