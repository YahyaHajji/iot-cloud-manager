import json
import logging
import os
import random
import re
import signal
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

import paho.mqtt.client as mqtt


DEVICE_ID_PATTERN = re.compile(r"^[a-z0-9-]{3,50}$")
MEASUREMENT_TYPES = {
    "temperature": ("°C", -40.0, 85.0),
    "humidity": ("%", 0.0, 100.0),
    "pressure": ("hPa", 300.0, 1100.0),
    "co2": ("ppm", 0.0, 10000.0),
    "water_volume": ("L", 0.0, None),
    "presence": ("bool", 0.0, 1.0),
}
DEFAULT_MEASUREMENT_TYPES = ("temperature", "humidity")
SIMULATION_RANGES = {
    "temperature": (20.0, 26.0),
    "humidity": (35.0, 65.0),
    "pressure": (980.0, 1030.0),
    "co2": (400.0, 2000.0),
}
STOP_EVENT = threading.Event()


@dataclass(frozen=True)
class SensorConfig:
    device_id: str
    interval_sec: int
    password: str
    types: tuple[str, ...] = DEFAULT_MEASUREMENT_TYPES
    silent_after: int | None = None


def utc_timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def load_sensor_configs(raw_config):
    try:
        entries = json.loads(raw_config)
    except (json.JSONDecodeError, TypeError) as error:
        raise ValueError("SIMULATOR_SENSORS must be a JSON array") from error

    if not isinstance(entries, list) or not entries:
        raise ValueError("SIMULATOR_SENSORS must contain at least one sensor")

    sensors = []
    seen_device_ids = set()
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("Each sensor must be a JSON object")

        device_id = entry.get("deviceId")
        interval_sec = entry.get("intervalSec")
        password = entry.get("password")
        types = entry.get("types", list(DEFAULT_MEASUREMENT_TYPES))
        silent_after = entry.get("silentAfter")
        if not isinstance(device_id, str) or not DEVICE_ID_PATTERN.fullmatch(device_id):
            raise ValueError(f"Invalid deviceId: {device_id!r}")
        if device_id in seen_device_ids:
            raise ValueError(f"Duplicate deviceId: {device_id}")
        if (
            isinstance(interval_sec, bool)
            or not isinstance(interval_sec, int)
            or not 1 <= interval_sec <= 3600
        ):
            raise ValueError(f"intervalSec for {device_id} must be between 1 and 3600")
        if not isinstance(password, str) or not password.strip():
            raise ValueError(f"Sensor {device_id} must have a non-empty password")
        if (
            not isinstance(types, list)
            or not types
            or any(
                not isinstance(item, str) or item not in MEASUREMENT_TYPES
                for item in types
            )
            or len(types) != len(set(types))
        ):
            raise ValueError(f"types for {device_id} must be a non-empty list of unique supported measurement types")

        if silent_after is not None and (
            isinstance(silent_after, bool)
            or not isinstance(silent_after, int)
            or silent_after < 1
        ):
            raise ValueError(f"silentAfter for {device_id} must be a positive integer")

        seen_device_ids.add(device_id)
        sensors.append(
            SensorConfig(device_id, interval_sec, password, tuple(types), silent_after)
        )

    return sensors


def telemetry_payload(device_id, types=DEFAULT_MEASUREMENT_TYPES, anomaly=False, water_volume=None):
    measurements = []
    for measurement_type in types:
        unit = MEASUREMENT_TYPES[measurement_type][0]
        if measurement_type == "temperature" and anomaly:
            value = 45.0
        elif measurement_type == "water_volume" and water_volume is not None:
            value = round(water_volume, 2)
        elif measurement_type == "presence":
            value = random.choice((0, 1))
        elif measurement_type == "water_volume":
            value = round(random.uniform(0.0, 1000.0), 2)
        else:
            lower, upper = SIMULATION_RANGES[measurement_type]
            value = round(random.uniform(lower, upper), 1)
        measurements.append({"type": measurement_type, "value": value, "unit": unit})

    return {
        "schemaVersion": 1,
        "messageId": str(uuid.uuid4()),
        "deviceId": device_id,
        "timestamp": utc_timestamp(),
        "measurements": measurements,
    }


def status_payload(device_id, status, interval_sec=None, reason=None, enabled=True):
    payload = {
        "schemaVersion": 1,
        "deviceId": device_id,
        "status": status,
    }
    if status == "online":
        payload.update(
            {
                "timestamp": utc_timestamp(),
                "intervalSec": interval_sec,
                "enabled": enabled,
                "firmware": "sim-1.0.0",
            }
        )
    elif reason == "shutdown":
        payload["timestamp"] = utc_timestamp()
    if reason:
        payload["reason"] = reason
    return payload


def process_command(command, state):
    command_id = command.get("commandId")
    command_type = command.get("type")
    params = command.get("params")
    if (
        type(command.get("schemaVersion")) is not int
        or command["schemaVersion"] != 1
        or not isinstance(command_id, str)
        or not command_id
    ):
        return command_id, "error", "schemaVersion 1 and commandId are required", False
    if not isinstance(params, dict):
        return command_id, "error", "params must be an object", False

    if command_type == "set_interval":
        interval_sec = params.get("intervalSec")
        if (
            isinstance(interval_sec, bool)
            or not isinstance(interval_sec, int)
            or not 1 <= interval_sec <= 3600
        ):
            return command_id, "error", "intervalSec must be between 1 and 3600", False
        previous_interval = state["interval_sec"]
        state["interval_sec"] = interval_sec
        return command_id, "ok", f"intervalSec changed from {previous_interval} to {interval_sec}", True
    if command_type == "enable":
        state["enabled"] = True
        return command_id, "ok", "Sensor enabled", True
    if command_type == "disable":
        state["enabled"] = False
        return command_id, "ok", "Sensor disabled", True
    if command_type == "ping":
        return command_id, "ok", "pong", False
    return command_id, "error", f"Unknown command type: {command_type}", False


def publish(client, topic, payload, retain=False):
    result = client.publish(
        topic,
        json.dumps(payload, separators=(",", ":")),
        qos=1,
        retain=retain,
    )
    if result.rc != mqtt.MQTT_ERR_SUCCESS:
        logging.warning("MQTT publish failed for %s (rc=%s)", topic, result.rc)
    return result


def parse_mqtt_tls(value):
    normalized = value.strip().lower()
    if normalized not in {"true", "false"}:
        raise ValueError("MQTT_TLS must be true or false")
    return normalized == "true"


def create_mqtt_client(sensor, mqtt_tls, mqtt_ca_certs=None):
    client = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        client_id=sensor.device_id,
        protocol=mqtt.MQTTv311,
    )
    client.username_pw_set(sensor.device_id, sensor.password)
    if mqtt_tls:
        if mqtt_ca_certs:
            client.tls_set(ca_certs=mqtt_ca_certs)
        else:
            client.tls_set()
    topic_prefix = f"iot/devices/{sensor.device_id}"
    client.will_set(
        f"{topic_prefix}/status",
        json.dumps(status_payload(sensor.device_id, "offline", reason="connection_lost")),
        qos=1,
        retain=True,
    )
    return client


def run_sensor(
    sensor, broker_host, broker_port, heartbeat_interval_sec,
    anomaly_every_n=0, mqtt_tls=False, mqtt_ca_certs=None
):
    topic_prefix = f"iot/devices/{sensor.device_id}"
    connected = threading.Event()
    state_changed = threading.Event()
    state_lock = threading.Lock()
    state = {"interval_sec": sensor.interval_sec, "enabled": True}
    next_heartbeat = 0.0
    client = create_mqtt_client(sensor, mqtt_tls, mqtt_ca_certs)

    def on_connect(mqtt_client, _userdata, _flags, reason_code, _properties):
        nonlocal next_heartbeat
        if reason_code.is_failure:
            logging.warning("Connection rejected for %s: %s", sensor.device_id, reason_code)
            return
        connected.set()
        next_heartbeat = time.monotonic() + heartbeat_interval_sec
        mqtt_client.subscribe(f"{topic_prefix}/commands", qos=1)
        with state_lock:
            interval_sec = state["interval_sec"]
            enabled = state["enabled"]
        publish(
            mqtt_client,
            f"{topic_prefix}/status",
            status_payload(sensor.device_id, "online", interval_sec, enabled=enabled),
            retain=True,
        )
        logging.info("%s connected; telemetry every %ss", sensor.device_id, interval_sec)

    def on_disconnect(_mqtt_client, _userdata, _disconnect_flags, _reason_code, _properties):
        connected.clear()

    def on_message(mqtt_client, _userdata, message):
        try:
            command = json.loads(message.payload.decode("utf-8"))
            if not isinstance(command, dict):
                raise ValueError("command must be a JSON object")
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as error:
            logging.warning("Invalid command for %s: %s", sensor.device_id, error)
            return
        if not isinstance(command.get("commandId"), str) or not command["commandId"]:
            logging.warning("Ignoring command for %s without a valid commandId", sensor.device_id)
            return

        with state_lock:
            command_id, result, text, status_changed = process_command(command, state)
            interval_sec = state["interval_sec"]
            enabled = state["enabled"]
        publish(
            mqtt_client,
            f"{topic_prefix}/commands/ack",
            {
                "schemaVersion": 1,
                "commandId": command_id,
                "deviceId": sensor.device_id,
                "result": result,
                "message": text,
                "timestamp": utc_timestamp(),
            },
        )
        if status_changed:
            publish(
                mqtt_client,
                f"{topic_prefix}/status",
                status_payload(sensor.device_id, "online", interval_sec, enabled=enabled),
                retain=True,
            )
            state_changed.set()

    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message

    while not STOP_EVENT.is_set():
        try:
            client.connect(broker_host, broker_port, keepalive=30)
            break
        except OSError as error:
            logging.warning("%s cannot reach MQTT broker: %s", sensor.device_id, error)
            STOP_EVENT.wait(5)

    if STOP_EVENT.is_set():
        return

    client.loop_start()
    next_telemetry = 0.0
    telemetry_count = 0
    silent_logged = False
    water_volume = 0.0
    try:
        while not STOP_EVENT.is_set():
            if not connected.wait(timeout=0.5):
                continue

            now = time.monotonic()
            with state_lock:
                interval_sec = state["interval_sec"]
                enabled = state["enabled"]
            if (
                sensor.silent_after is not None
                and telemetry_count >= sensor.silent_after
            ):
                # Panne simulée : le capteur reste connecté mais n'envoie plus
                # ni télémétrie ni statut, sans publier « offline ».
                if not silent_logged:
                    logging.warning(
                        "%s silent after %s measurements (simulated failure)",
                        sensor.device_id,
                        telemetry_count,
                    )
                    silent_logged = True
                STOP_EVENT.wait(0.5)
                continue
            if enabled and now >= next_telemetry:
                telemetry_count += 1
                is_anomaly = anomaly_every_n > 0 and telemetry_count % anomaly_every_n == 0
                water_volume = round(water_volume + random.uniform(0.01, 0.5), 2)
                publish(
                    client,
                    f"{topic_prefix}/telemetry",
                    telemetry_payload(
                        sensor.device_id,
                        types=sensor.types,
                        anomaly=is_anomaly,
                        water_volume=water_volume,
                    ),
                )
                next_telemetry = now + interval_sec
            if now >= next_heartbeat:
                with state_lock:
                    interval_sec = state["interval_sec"]
                    enabled = state["enabled"]
                publish(
                    client,
                    f"{topic_prefix}/status",
                    status_payload(sensor.device_id, "online", interval_sec, enabled=enabled),
                    retain=True,
                )
                next_heartbeat = now + heartbeat_interval_sec

            next_event = next_telemetry if enabled else next_heartbeat
            wait_for = min(next_event, next_heartbeat) - time.monotonic()
            state_changed.wait(min(0.5, max(0.0, wait_for)))
            if state_changed.is_set():
                next_telemetry = time.monotonic()
                state_changed.clear()
    finally:
        if client.is_connected():
            result = publish(
                client,
                f"{topic_prefix}/status",
                status_payload(sensor.device_id, "offline", reason="shutdown"),
                retain=True,
            )
            if result.rc == mqtt.MQTT_ERR_SUCCESS:
                result.wait_for_publish(timeout=2)
            client.disconnect()
        client.loop_stop()


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    raw_sensors = os.getenv("SIMULATOR_SENSORS")
    if raw_sensors is None:
        raise ValueError("SIMULATOR_SENSORS is required and must include a password for every sensor")
    sensors = load_sensor_configs(raw_sensors)
    broker_host = os.getenv("MQTT_HOST", "localhost")
    broker_port = int(os.getenv("MQTT_PORT", "1883"))
    mqtt_tls = parse_mqtt_tls(os.getenv("MQTT_TLS", "false"))
    mqtt_ca_certs = os.getenv("MQTT_CA_CERTS")
    heartbeat_interval_sec = int(os.getenv("HEARTBEAT_INTERVAL_SEC", "30"))
    if not 1 <= heartbeat_interval_sec <= 3600:
        raise ValueError("HEARTBEAT_INTERVAL_SEC must be between 1 and 3600")
    anomaly_every_n = int(os.getenv("ANOMALY_EVERY_N", "0"))
    if anomaly_every_n < 0:
        raise ValueError("ANOMALY_EVERY_N must be 0 (disabled) or a positive integer")

    def request_shutdown(_signal_number, _frame):
        STOP_EVENT.set()

    signal.signal(signal.SIGINT, request_shutdown)
    signal.signal(signal.SIGTERM, request_shutdown)

    threads = [
        threading.Thread(
            target=run_sensor,
            args=(
                sensor,
                broker_host,
                broker_port,
                heartbeat_interval_sec,
                anomaly_every_n,
                mqtt_tls,
                mqtt_ca_certs,
            ),
            name=sensor.device_id,
        )
        for sensor in sensors
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()


if __name__ == "__main__":
    main()