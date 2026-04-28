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

tank_level = 78
pump_cycle = 0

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

def generate_pump():
    global pump_cycle
    pump_cycle += 1

    r = random.random()

    if r < 0.75:
        status = "running"
        vib = random.uniform(2, 5)
        temp = random.uniform(40, 58)

    elif r < 0.95:
        status = "warning"
        vib = random.uniform(8, 11)
        temp = random.uniform(60, 75)

    else:
        status = "critical"
        vib = random.uniform(11, 14)
        temp = random.uniform(75, 88)

    return {
        "timestamp": now(),
        "pump_id": "PUMP_01",
        "building_id": "BLD_001",
        "tank_id": "TANK_01",
        "status": status,
        "current_amps": round(random.uniform(6, 12), 2),
        "vibration_mm_s": round(vib, 2),
        "temperature_celsius": round(temp, 2),
        "flow_rate_lpm": round(random.uniform(120, 180), 2),
        "pressure_psi": round(random.uniform(28, 55), 2)
    }

def generate_tank():
    global tank_level

    if tank_level > 60:
        tank_level -= random.uniform(0.4, 1.0)

    elif tank_level > 40:
        tank_level -= random.uniform(0.6, 1.3)

    elif tank_level > 25:
        tank_level -= random.uniform(0.8, 1.6)

    else:
        tank_level += random.uniform(8, 15)

    tank_level = max(15, min(85, tank_level))

    return {
        "timestamp": now(),
        "tank_id": "TANK_01",
        "building_id": "BLD_001",
        "capacity_liters": 5000,
        "current_level_liters": round(tank_level * 50, 2),
        "level_percentage": round(tank_level, 2),
        "inlet_flow_rate_lpm": round(random.uniform(50, 150), 2),
        "outlet_flow_rate_lpm": round(random.uniform(50, 140), 2)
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
    pump = generate_pump()
    tank = generate_tank()
    cons = generate_consumption()

    client.publish("homenet/pump", json.dumps(pump))
    client.publish("homenet/tank", json.dumps(tank))
    client.publish("homenet/consumption", json.dumps(cons))

    print(
        f"Published | Pump: {pump['status']} | "
        f"Tank: {tank['level_percentage']:.2f}%"
    )

    time.sleep(3)