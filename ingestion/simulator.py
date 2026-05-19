import time
import random
import json
import csv
import os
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
    "T001": 78,
    "T002": 65,
    "T003": 55,
    "T004": 70,
}

PUMP_TANK_MAP = {
    "P001": "T001",
    "P002": "T002",
    "C001": "T003",
    "P003": "T004",
}

pump_cycle = 0
pump_health = {p["pump_id"]: 1.0 for p in PUMPS}
PUMP_HEALTH_MIN = 0.3
PUMP_HEALTH_DECAY = 0.01

HISTORY_FILE = "data/realtime/consumption_history.csv"
os.makedirs("data/realtime", exist_ok=True)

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

def generate_pump(pump_id, tank_id):
    global pump_cycle
    pump_cycle += 1

    health = pump_health.get(pump_id, 1.0)
    health = max(PUMP_HEALTH_MIN, health - PUMP_HEALTH_DECAY)
    pump_health[pump_id] = health

    degrade = 1.0 - health

    vib = 2.0 + degrade * 12.0 + random.uniform(-0.3, 0.3)
    temp = 45.0 + degrade * 40.0 + random.uniform(-1.0, 1.0)
    pressure = max(1.0, 55.0 - degrade * 30.0 + random.uniform(-2.0, 2.0))
    flow = max(80.0, 180.0 - degrade * 90.0 + random.uniform(-5.0, 5.0))
    current = 6.0 + degrade * 6.0 + random.uniform(-0.5, 0.5)

    if health < 0.5:
        status = "critical"
    elif health < 0.7:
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
    level = tank_levels[tank_id]
    tank_type = TANK_ID_TO_TYPE.get(tank_id, "PW")
    sc = _drain_scale_for_type(tank_type)

    if level > 60:
        level -= random.uniform(0.4, 1.0) * sc

    elif level > 40:
        level -= random.uniform(0.6, 1.3) * sc

    elif level > 25:
        level -= random.uniform(0.8, 1.6) * sc

    else:
        level += random.uniform(8, 15)

    level = max(15, min(85, level))
    tank_levels[tank_id] = level

    return {
        "timestamp": now(),
        "tank_id": tank_id,
        "building_id": "BLD_001",
        "type": tank_type,
        "capacity_liters": 5000,
        "current_level_liters": round(level * 50, 2),
        "level_percentage": round(level, 2),
        "inlet_flow_rate_lpm": round(random.uniform(50, 150), 2),
        "outlet_flow_rate_lpm": round(random.uniform(50, 140), 2),
    }

def generate_consumption():
    val = round(random.uniform(15, 55), 2)
    append_history(val)

    return {
        "timestamp": now(),
        "building_id": "BLD_001",
        "consumption_liters": val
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