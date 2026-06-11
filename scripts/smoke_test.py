#!/usr/bin/env python
"""
PharmaNET smoke test against a running API (default http://127.0.0.1:8000).

Usage (from repo root, with venv active):
  python scripts/smoke_test.py
  python scripts/smoke_test.py --base http://192.168.1.10:8000

Requires: API running (uvicorn api.main:app). Simulator optional for LIVE status.
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request


def _get(base: str, path: str) -> tuple[int, dict]:
    with urllib.request.urlopen(f"{base}{path}", timeout=30) as resp:
        return resp.status, json.loads(resp.read().decode())


def _post(base: str, path: str) -> tuple[int, dict]:
    req = urllib.request.Request(f"{base}{path}", method="POST")
    with urllib.request.urlopen(req, timeout=180) as resp:
        return resp.status, json.loads(resp.read().decode())


def main() -> int:
    parser = argparse.ArgumentParser(description="PharmaNET API smoke test")
    parser.add_argument("--base", default="http://127.0.0.1:8000", help="API base URL")
    args = parser.parse_args()
    base = args.base.rstrip("/")

    try:
        code, health = _get(base, "/health")
        assert code == 200 and health.get("status") == "ok", health
        print(f"PASS GET /health -> {health}")

        path = "/water/run?building_id=BLD_001&mode=latest&tank_mode=latest&pump_mode=latest"
        code, data = _post(base, path)
        assert code == 200, code
        assert data.get("status") == "ok", data.get("status")
        tanks = data.get("multi_tank_insights") or []
        pumps = (
            (data.get("system_state") or {})
            .get("assets", {})
            .get("water", {})
            .get("pumps")
            or []
        )
        print(f"PASS POST /water/run -> building={data.get('building_id')} tanks={len(tanks)} pumps={len(pumps)}")
        print(f"     site_live_status={(data.get('site_live_status') or {}).get('status')}")
        if len(tanks) < 4:
            print("WARN: fewer than 4 tanks — start simulator for full multi-asset demo")
        print("SMOKE OK")
        return 0
    except urllib.error.URLError as e:
        print(f"SMOKE FAIL: cannot reach API at {base} — start uvicorn first ({e})")
        return 1
    except AssertionError as e:
        print(f"SMOKE FAIL: {e}")
        return 1
    except Exception as e:
        print(f"SMOKE FAIL: {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
