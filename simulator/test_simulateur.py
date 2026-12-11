import json
import re
import threading
import uuid
from datetime import datetime, timezone

import pytest

import simulateur
from simulateur import (
    SensorConfig,
    load_sensor_configs,
    process_command,
    run_sensor,
    telemetry_payload,
)


DEVICE_ID_PATTERN = re.compile(r"^[a-z0-9-]{3,50}$")


def test_telemetry_payload_matches_contract():
    payload = telemetry_payload("sensor-room-01")

    assert payload["schemaVersion"] == 1
    assert uuid.UUID(payload["messageId"]).version == 4
    assert DEVICE_ID_PATTERN.fullmatch(payload["deviceId"])
    timestamp = datetime.fromisoformat(payload["timestamp"].replace("Z", "+00:00"))
    assert timestamp.tzinfo == timezone.utc
    assert payload["timestamp"].endswith("Z")

    measurements = {measurement["type"]: measurement for measurement in payload["measurements"]}
    assert set(measurements) == {"temperature", "humidity"}
    for measurement in measurements.values():
        assert set(measurement) == {"type", "value", "unit"}

    assert -40 <= measurements["temperature"]["value"] <= 85
    assert measurements["temperature"]["unit"] == "°C"
    assert 0 <= measurements["humidity"]["value"] <= 100
    assert measurements["humidity"]["unit"] == "%"


def test_telemetry_payload_can_generate_an_in_range_anomaly():
    payload = telemetry_payload("sensor-room-01", anomaly=True)
    temperature = next(item for item in payload["measurements"] if item["type"] == "temperature")

    assert temperature["value"] == 45.0
    assert -40 <= temperature["value"] <= 85


def test_telemetry_payload_supports_all_contract_measurement_types():
    types = ["temperature", "humidity", "pressure", "co2", "water_volume", "presence"]
    payload = telemetry_payload("sensor-room-01", types=types, water_volume=12.5)
    measurements = {measurement["type"]: measurement for measurement in payload["measurements"]}
    contract = {
        "temperature": ("°C", -40, 85),
        "humidity": ("%", 0, 100),
        "pressure": ("hPa", 300, 1100),
        "co2": ("ppm", 0, 10000),
        "water_volume": ("L", 0, None),
        "presence": ("bool", 0, 1),
    }

    assert set(measurements) == set(types)
    for measurement_type, (unit, minimum, maximum) in contract.items():
        measurement = measurements[measurement_type]
        assert measurement["unit"] == unit
        assert measurement["value"] >= minimum
        if maximum is not None:
            assert measurement["value"] <= maximum
    assert measurements["water_volume"]["value"] == 12.5
    assert measurements["presence"]["value"] in (0, 1)


def test_load_sensor_configs_rejects_invalid_json():
    with pytest.raises(ValueError, match="SIMULATOR_SENSORS must be a JSON array"):
        load_sensor_configs("{")


def test_load_sensor_configs_rejects_duplicate_device_ids():
    sensors = [
        {"deviceId": "sensor-room-01", "intervalSec": 5, "password": "CHANGE_ME"},
        {"deviceId": "sensor-room-01", "intervalSec": 10, "password": "CHANGE_ME"},
    ]

    with pytest.raises(ValueError, match="Duplicate deviceId: sensor-room-01"):
        load_sensor_configs(json.dumps(sensors))


def test_load_sensor_configs_requires_a_password():
    with pytest.raises(ValueError, match="must have a non-empty password"):
        load_sensor_configs(
            json.dumps([{"deviceId": "sensor-room-01", "intervalSec": 5}])
        )


def test_load_sensor_configs_loads_credentials_without_changing_them():
    sensors = load_sensor_configs(
        json.dumps(
            [{"deviceId": "sensor-room-01", "intervalSec": 5, "password": "CHANGE_ME"}]
        )
    )

    assert len(sensors) == 1
    assert sensors[0].device_id == "sensor-room-01"
    assert sensors[0].interval_sec == 5
    assert sensors[0].password == "CHANGE_ME"
    assert sensors[0].types == ("temperature", "humidity")


def test_load_sensor_configs_loads_selected_types():
    sensors = load_sensor_configs(
        json.dumps(
            [
                {
                    "deviceId": "sensor-room-01",
                    "intervalSec": 5,
                    "password": "CHANGE_ME",
                    "types": ["temperature", "co2"],
                }
            ]
        )
    )

    assert sensors[0].types == ("temperature", "co2")


@pytest.mark.parametrize("types", [[], ["unknown"], ["co2", "co2"], "co2"])
def test_load_sensor_configs_rejects_invalid_types(types):
    with pytest.raises(ValueError, match="types for sensor-room-01"):
        load_sensor_configs(
            json.dumps(
                [
                    {
                        "deviceId": "sensor-room-01",
                        "intervalSec": 5,
                        "password": "CHANGE_ME",
                        "types": types,
                    }
                ]
            )
        )


def test_process_command_updates_sensor_state_and_acknowledges_results():
    state = {"interval_sec": 5, "enabled": True}

    assert process_command(
        {"schemaVersion": 1, "commandId": "cmd-1", "type": "set_interval", "params": {"intervalSec": 10}},
        state,
    ) == ("cmd-1", "ok", "intervalSec changed from 5 to 10", True)
    assert state["interval_sec"] == 10
    assert process_command(
        {"schemaVersion": 1, "commandId": "cmd-2", "type": "disable", "params": {}},
        state,
    ) == ("cmd-2", "ok", "Sensor disabled", True)
    assert state["enabled"] is False
    assert process_command(
        {"schemaVersion": 1, "commandId": "cmd-3", "type": "enable", "params": {}},
        state,
    ) == ("cmd-3", "ok", "Sensor enabled", True)
    assert state["enabled"] is True
    assert process_command(
        {"schemaVersion": 1, "commandId": "cmd-4", "type": "ping", "params": {}},
        state,
    ) == ("cmd-4", "ok", "pong", False)


def test_process_command_rejects_invalid_interval_without_changing_state():
    state = {"interval_sec": 5, "enabled": True}

    result = process_command(
        {"schemaVersion": 1, "commandId": "cmd-1", "type": "set_interval", "params": {"intervalSec": True}},
        state,
    )

    assert result[1] == "error"
    assert result[3] is False
    assert state["interval_sec"] == 5


def _config(**extra):
    return json.dumps(
        [{"deviceId": "sensor-room-01", "intervalSec": 5, "password": "CHANGE_ME", **extra}]
    )


def test_silent_after_is_optional_and_loaded():
    assert load_sensor_configs(_config())[0].silent_after is None
    assert load_sensor_configs(_config(silentAfter=3))[0].silent_after == 3


@pytest.mark.parametrize("value", [0, -1, "3", 1.5, True])
def test_load_sensor_configs_rejects_invalid_silent_after(value):
    with pytest.raises(ValueError, match="silentAfter for sensor-room-01"):
        load_sensor_configs(_config(silentAfter=value))


class _FakeResult:
    rc = 0

    def wait_for_publish(self, timeout=None):
        pass


class _FakeClient:
    def __init__(self):
        self.published = []
        self.on_connect = None
        self.on_disconnect = None
        self.on_message = None
        self.connected = False

    def connect(self, *_args, **_kwargs):
        self.connected = True

    def loop_start(self):
        class _Ok:
            is_failure = False

        self.on_connect(self, None, None, _Ok(), None)

    def loop_stop(self):
        pass

    def subscribe(self, *_args, **_kwargs):
        pass

    def is_connected(self):
        return self.connected

    def disconnect(self):
        self.connected = False

    def publish(self, topic, payload, qos=0, retain=False):
        self.published.append((topic, json.loads(payload)))
        return _FakeResult()


def _run_sensor_for(monkeypatch, sensor, duration):
    fake = _FakeClient()
    monkeypatch.setattr(simulateur, "create_mqtt_client", lambda *_a, **_k: fake)
    simulateur.STOP_EVENT.clear()
    thread = threading.Thread(
        target=run_sensor, args=(sensor, "localhost", 1883, 3600), daemon=True
    )
    thread.start()
    threading.Timer(duration, simulateur.STOP_EVENT.set).start()
    thread.join(timeout=duration + 5)
    simulateur.STOP_EVENT.clear()
    return fake


def test_sensor_goes_silent_but_stays_connected(monkeypatch):
    sensor = SensorConfig("sensor-room-01", 1, "CHANGE_ME", silent_after=2)
    fake = _run_sensor_for(monkeypatch, sensor, 5)

    telemetry = [p for t, p in fake.published if t.endswith("/telemetry")]
    statuses = [p["status"] for t, p in fake.published if t.endswith("/status")]
    assert len(telemetry) == 2
    # « online » au démarrage, « offline » seulement à l'arrêt propre : jamais
    # de statut publié pendant la panne simulée.
    assert statuses == ["online", "offline"]


def test_sensor_without_silent_after_keeps_sending(monkeypatch):
    sensor = SensorConfig("sensor-room-01", 1, "CHANGE_ME")
    fake = _run_sensor_for(monkeypatch, sensor, 3.5)

    telemetry = [p for t, p in fake.published if t.endswith("/telemetry")]
    assert len(telemetry) >= 3
