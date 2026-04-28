from services.asset_service import update_pump, update_tank, update_consumption
import json
import paho.mqtt.client as mqtt

BROKER = "broker.hivemq.com"
PORT = 1883


def on_connect(client, userdata, flags, rc):
    print("Connected to MQTT broker")
    client.subscribe("homenet/#")


def on_message(client, userdata, msg):
    try:
        data = json.loads(msg.payload.decode())

        if msg.topic == "homenet/pump":
            update_pump(data)
            print("Pump updated")

        elif msg.topic == "homenet/tank":
            update_tank(data)
            print("Tank updated")

        elif msg.topic == "homenet/consumption":
            update_consumption(data)
            print("Consumption updated")

    except Exception as e:
        print("Error:", e)


def start_consumer():
    client = mqtt.Client()
    client.on_connect = on_connect
    client.on_message = on_message

    client.connect(BROKER, PORT)
    print("Starting MQTT consumer...")
    client.loop_forever()


if __name__ == "__main__":
    start_consumer()