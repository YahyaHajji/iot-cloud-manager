#!/usr/bin/env python3
"""Interactive, development-only API seeder. It never writes directly to PostgreSQL."""

import argparse
import getpass
import json
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen


API_DEFAULT = "http://127.0.0.1:8080"
USERNAMES = ("iot-seed-user-01", "iot-seed-user-02", "iot-seed-user-03")
DEVICES = tuple(
    {
        "deviceId": f"sensor-room-{number:02d}",
        "name": name,
        "intervalSec": interval,
        "location": location,
        "description": f"Capteur IoT de développement — {name}",
    }
    for number, name, location, interval in (
        (1, "Salle serveur", "Bâtiment A", 5),
        (2, "Salle de réunion", "Bâtiment A", 10),
        (3, "Bureau direction", "Bâtiment A", 15),
        (4, "Accueil", "Bâtiment A", 15),
        (5, "Salle électrique", "Bâtiment A", 30),
        (6, "Open space", "Bâtiment B", 10),
        (7, "Atelier", "Bâtiment B", 15),
        (8, "Stockage", "Bâtiment B", 30),
        (9, "Couloir nord", "Bâtiment B", 15),
        (10, "Couloir sud", "Bâtiment B", 15),
    )
)
THRESHOLDS = {
    device["deviceId"]: {
        "deviceId": device["deviceId"],
        "type": "temperature",
        "minThreshold": 15.0,
        "maxThreshold": 27.0 if device["deviceId"] == "sensor-room-01" else 30.0,
        "enabled": True,
    }
    for device in DEVICES
}
COMMAND_PLAN = (
    ("sensor-room-01", "ping", {}),
    ("sensor-room-02", "ping", {}),
    ("sensor-room-01", "set_interval", {"intervalSec": 5}),
    ("sensor-room-02", "set_interval", {"intervalSec": 10}),
    ("sensor-room-01", "enable", {}),
    ("sensor-room-02", "enable", {}),
    ("sensor-room-01", "disable", {}),
    ("sensor-room-01", "enable", {}),
    ("sensor-room-01", "ping", {}),
    ("sensor-room-02", "ping", {}),
)


class SeedError(Exception):
    pass


class Api:
    def __init__(self, base_url):
        self.base_url = base_url.rstrip("/")
        self.token = None

    def request(self, method, path, payload=None):
        body = None if payload is None else json.dumps(payload).encode("utf-8")
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        request = Request(self.base_url + path, data=body, headers=headers, method=method)
        try:
            with urlopen(request, timeout=10) as response:
                content = response.read()
        except HTTPError as error:
            raise SeedError(f"{method} {path} returned HTTP {error.code}") from None
        except URLError:
            raise SeedError(f"{method} {path} could not reach the local API") from None
        if not content:
            return None
        try:
            return json.loads(content)
        except json.JSONDecodeError:
            raise SeedError(f"{method} {path} returned a non-JSON response") from None


def password_prompt(username):
    while True:
        password = getpass.getpass(f"New password for {username} (hidden, 12+ chars): ")
        confirmation = getpass.getpass("Confirm password (hidden): ")
        byte_length = len(password.encode("utf-8"))
        if password != confirmation:
            print("Passwords did not match; try again.")
        elif byte_length < 12 or byte_length > 72:
            print("Password must be 12–72 UTF-8 bytes.")
        else:
            return password


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Apply the reviewed development seed")
    parser.add_argument("--commands", action="store_true", help="Also publish the one-time 10-command MQTT plan")
    parser.add_argument("--api", default=API_DEFAULT, help="Local backend URL (loopback only)")
    args = parser.parse_args()

    if args.commands and not args.apply:
        parser.error("--commands requires --apply")
    parsed_url = urlparse(args.api)
    if parsed_url.scheme != "http" or parsed_url.hostname not in {"127.0.0.1", "localhost"}:
        raise SeedError("This development seeder accepts only an HTTP loopback API URL.")

    active_raw = input("Simulator device IDs currently configured [sensor-room-01,sensor-room-02]: ").strip()
    active_ids = set(filter(None, (item.strip() for item in (active_raw or "sensor-room-01,sensor-room-02").split(","))))
    known_ids = {device["deviceId"] for device in DEVICES}
    if not active_ids or not active_ids.issubset(known_ids):
        raise SeedError("Configured simulator IDs must be selected from sensor-room-01 through sensor-room-10.")
    if args.commands and not {"sensor-room-01", "sensor-room-02"}.issubset(active_ids):
        raise SeedError("The command plan requires active simulator sensors sensor-room-01 and sensor-room-02.")

    if not args.apply:
        print("PLAN ONLY — no API calls or database writes were made.")
        print(f"API: {args.api}")
        print(f"Create-only users: {', '.join(USERNAMES)} (role USER)")
        print(f"Create-only devices: {len(DEVICES)}; new devices enabled for simulator IDs: {', '.join(sorted(active_ids))}; existing states unchanged")
        print(f"Create-only temperature thresholds: {len(THRESHOLDS)}; sensor-room-01 max = 27 °C")
        print("Measurements, processed_messages and alerts will come from valid MQTT telemetry.")
        print("device_commands are a separate, one-time API/MQTT action; none are sent by this plan.")
        print("Review this plan and the script before using --apply.")
        return 0

    if input("Type APPLY-DEV-SEED to continue: ").strip() != "APPLY-DEV-SEED":
        print("Cancelled; no API writes were made.")
        return 0

    api = Api(args.api)
    admin_username = input("Existing ADMIN username: ").strip()
    admin_password = getpass.getpass("Existing ADMIN password (hidden): ")
    auth = api.request("POST", "/api/auth/login", {"username": admin_username, "password": admin_password})
    api.token = auth.get("accessToken") if isinstance(auth, dict) else None
    admin_password = None
    if not api.token:
        raise SeedError("Login response did not contain an access token.")
    current_user = api.request("GET", "/api/auth/me")
    if not isinstance(current_user, dict) or current_user.get("role") != "ADMIN":
        raise SeedError("The API session is not an enabled ADMIN account.")

    users = api.request("GET", "/api/users")
    devices = api.request("GET", "/api/devices")
    types = api.request("GET", "/api/measurement-types")
    if not all(isinstance(rows, list) for rows in (users, devices, types)):
        raise SeedError("A preflight list endpoint did not return an array.")
    temperature = next((item for item in types if item.get("type") == "temperature"), None)
    if not temperature or not temperature.get("enabled") or temperature.get("unit") != "°C":
        raise SeedError("Enabled temperature type with unit °C is required before seeding.")

    existing_usernames = {str(user.get("username", "")).lower() for user in users}
    pending_users = [(username, password_prompt(username)) for username in USERNAMES if username not in existing_usernames]
    device_by_external_id = {device.get("deviceId"): device for device in devices}
    existing_thresholds = {}
    for device_id in THRESHOLDS:
        if device_id in device_by_external_id:
            existing_thresholds[device_id] = api.request("GET", f"/api/alerts/thresholds/{device_id}")
            if not isinstance(existing_thresholds[device_id], list):
                raise SeedError(f"Threshold preflight for {device_id} did not return an array.")
    room_one_threshold = next(
        (item for item in existing_thresholds.get("sensor-room-01", []) if item.get("type") == "temperature"),
        None,
    )
    if room_one_threshold and (
        room_one_threshold.get("maxThreshold") != 27.0
        or not room_one_threshold.get("enabled")
        or (room_one_threshold.get("minThreshold") is not None and room_one_threshold["minThreshold"] >= 27.0)
    ):
        raise SeedError("Existing sensor-room-01 temperature threshold conflicts with the required enabled max of 27 °C; it was not changed.")

    if args.commands:
        for device_id in ("sensor-room-01", "sensor-room-02"):
            row = device_by_external_id.get(device_id)
            if not row:
                continue
            history = api.request("GET", f"/api/devices/{row['id']}/commands")
            if history:
                raise SeedError(f"{device_id} already has command history; refusing to duplicate the one-time command plan.")
        print("The command plan is non-idempotent and leaves both simulator sensors enabled if all commands succeed.")
        if input("Type ISSUE-TEN-COMMANDS to publish it through MQTT: ").strip() != "ISSUE-TEN-COMMANDS":
            raise SeedError("Command plan cancelled before any seed writes.")

    print("Preflight passed. Applying create-only API records; existing records will be preserved.")
    created_devices = {}
    for definition in DEVICES:
        device_id = definition["deviceId"]
        existing = device_by_external_id.get(device_id)
        if existing:
            created_devices[device_id] = existing
            continue
        created = api.request("POST", "/api/devices", definition)
        created_devices[device_id] = created
        if device_id not in active_ids:
            api.request("PATCH", f"/api/devices/{created['id']}/enabled", {"enabled": False})

    for device_id, threshold in THRESHOLDS.items():
        current = existing_thresholds.get(device_id, [])
        if any(item.get("type") == "temperature" for item in current):
            continue
        api.request("POST", "/api/alerts/thresholds", threshold)

    for username, password in pending_users:
        api.request("POST", "/api/users", {"username": username, "password": password, "role": "USER"})
    for index in range(len(pending_users)):
        pending_users[index] = (pending_users[index][0], "")

    print("Base seed applied: create-only users, devices and thresholds completed.")
    print("No SQL was issued; telemetry/processed-message/alert rows still require the configured simulator.")

    if args.commands:
        for device_id, command_type, params in COMMAND_PLAN:
            device = created_devices.get(device_id) or device_by_external_id.get(device_id)
            command = api.request(
                "POST",
                f"/api/devices/{device['id']}/commands",
                {"type": command_type, "params": params},
            )
            command_id = str(command.get("commandId"))
            deadline = time.monotonic() + 15
            status = command.get("status", "PENDING")
            while status == "PENDING" and time.monotonic() < deadline:
                time.sleep(1)
                history = api.request("GET", f"/api/devices/{device['id']}/commands")
                status_row = next((item for item in history if str(item.get("commandId")) == command_id), None)
                status = status_row.get("status", "PENDING") if status_row else "PENDING"
            print(f"{device_id} {command_type}: actual backend status {status}")
        print("Command rows reflect API/MQTT acknowledgements or backend timeouts; none were fabricated.")

    api.token = None
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (SeedError, KeyError, TypeError) as error:
        print(f"Seed stopped safely: {error}", file=sys.stderr)
        raise SystemExit(1)
