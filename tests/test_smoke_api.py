"""
API smoke tests — in-process via ASGI (no live server required).
Uses project venv:  .\\venv\\Scripts\\python.exe -m pytest tests/test_smoke_api.py -v
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone

import httpx
import pytest

from api.main import app
import api.routes.reports as reports_module
import services.asset_service as asset_service_module


def _seed_demo_mqtt_state() -> None:
    """Minimal live state so /water/run returns multi-asset payloads without a simulator."""
    now = datetime.now(timezone.utc).isoformat()
    tanks = {
        "T001": {
            "tank_id": "T001",
            "building_id": "BLD_001",
            "type": "PW",
            "level_percentage": 72.0,
            "capacity_liters": 5000,
            "timestamp": now,
        },
        "T002": {
            "tank_id": "T002",
            "building_id": "BLD_001",
            "type": "WFI",
            "level_percentage": 68.0,
            "capacity_liters": 5000,
            "timestamp": now,
        },
        "T003": {
            "tank_id": "T003",
            "building_id": "BLD_001",
            "type": "SOLVENT",
            "level_percentage": 38.0,
            "capacity_liters": 5000,
            "timestamp": now,
        },
        "T004": {
            "tank_id": "T004",
            "building_id": "BLD_001",
            "type": "NITROGEN",
            "level_percentage": 28.0,
            "capacity_liters": 5000,
            "timestamp": now,
        },
    }
    pumps = {
        "P001": {
            "pump_id": "P001",
            "tank_id": "T001",
            "building_id": "BLD_001",
            "vibration_mm_s": 3.2,
            "temperature_celsius": 52.0,
            "health": 0.92,
            "status": "running",
            "timestamp": now,
        },
        "P002": {
            "pump_id": "P002",
            "tank_id": "T002",
            "building_id": "BLD_001",
            "vibration_mm_s": 3.8,
            "temperature_celsius": 54.0,
            "health": 0.9,
            "status": "running",
            "timestamp": now,
        },
        "P003": {
            "pump_id": "P003",
            "tank_id": "T003",
            "building_id": "BLD_001",
            "vibration_mm_s": 7.5,
            "temperature_celsius": 66.0,
            "health": 0.62,
            "status": "running",
            "timestamp": now,
        },
        "C001": {
            "pump_id": "C001",
            "tank_id": "T004",
            "building_id": "BLD_001",
            "vibration_mm_s": 8.2,
            "temperature_celsius": 68.0,
            "health": 0.55,
            "status": "running",
            "timestamp": now,
        },
    }
    asset_service_module.latest_state["tanks"] = tanks
    asset_service_module.latest_state["pumps"] = pumps


@pytest.fixture(autouse=True)
def _quiet_supervisor_summary(monkeypatch):
    """Avoid Windows console Unicode errors from emoji in print_supervisor_summary."""
    monkeypatch.setattr(reports_module, "print_supervisor_summary", lambda _result: None)


@pytest.fixture(autouse=True)
def _restore_mqtt_state():
    before = {
        "tanks": dict(asset_service_module.latest_state.get("tanks", {})),
        "pumps": dict(asset_service_module.latest_state.get("pumps", {})),
        "consumption": dict(asset_service_module.latest_state.get("consumption", {})),
    }
    _seed_demo_mqtt_state()
    yield
    asset_service_module.latest_state["tanks"] = before["tanks"]
    asset_service_module.latest_state["pumps"] = before["pumps"]
    asset_service_module.latest_state["consumption"] = before["consumption"]


async def _request(method: str, path: str):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        if method == "GET":
            return await client.get(path, timeout=30.0)
        return await client.post(path, timeout=180.0)


def test_health_smoke():
    response = asyncio.run(_request("GET", "/health"))
    assert response.status_code == 200
    body = response.json()
    assert body.get("status") == "ok"
    assert body.get("service") == "homenet-water-poc"


def test_water_run_smoke_contract():
    response = asyncio.run(
        _request(
            "POST",
            "/water/run?building_id=BLD_001&mode=latest&tank_mode=latest&pump_mode=latest",
        )
    )
    assert response.status_code == 200, response.text[:500]
    data = response.json()
    assert data.get("status") == "ok"
    assert data.get("building_id") == "BLD_001"

    tanks = data.get("multi_tank_insights") or []
    assert len(tanks) == 4, f"expected 4 tanks, got {len(tanks)}"

    pumps = (
        (data.get("system_state") or {})
        .get("assets", {})
        .get("water", {})
        .get("pumps")
        or []
    )
    assert len(pumps) == 4, f"expected 4 pumps, got {len(pumps)}"

    pump_ids = {str(p.get("pump_id")) for p in pumps}
    assert pump_ids == {"P001", "P002", "P003", "C001"}

    site_live = (data.get("site_live_status") or {}).get("status")
    assert site_live in ("ok", "live", "stale", "unknown"), site_live

    assert "alerts" in data
    assert "forecast" in data
    assert "maintenance" in data
