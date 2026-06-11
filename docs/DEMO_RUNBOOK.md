# PharmaNET — Demo Runbook

**Author:** Amogh D R

## Three terminals (required)

| # | Command | Purpose |
|---|---------|---------|
| 1 | `python -m uvicorn api.main:app --reload --host 0.0.0.0 --port 8000` | API + embedded MQTT consumer |
| 2 | `python ingestion/simulator.py` | Live tank/pump telemetry (~3s) |
| 3 | `cd water-app && npx expo start --lan -c` | Mobile app (use Wi‑Fi IP in `.env`) |

Do **not** run `mqtt_consumer.py` separately when using `api.main`.

## Mobile `.env`

```env
EXPO_PUBLIC_API_URL=http://YOUR_WIFI_IP:8000
```

Force LAN host if needed:

```powershell
$env:REACT_NATIVE_PACKAGER_HOSTNAME="YOUR_WIFI_IP"
npx expo start --lan -c
```

## Health checks

1. `curl http://127.0.0.1:8000/health` → `{"status":"ok",...}`
2. API logs: `Tank updated` every ~3s with simulator running
3. Phone: `http://YOUR_WIFI_IP:8000/docs` opens in browser
4. Dashboard: tank % changes over 30s; equipment risk animates on stressed units

## Leadership demo flow

1. **Dashboard** — Storage (T001–T004) + Equipment (P001–P003, C001)
2. **Alert notifications** toggle — problem detected (storage low / equipment risk + technician)
3. **Workflow demo** toggle — operational response → Operations accordion
4. **Details** — Site Intelligence executive summary
5. **Tasks** — work orders and assignments

## Backend `.env` (optional)

```env
OPENROUTER_API_KEY=sk-or-...
USE_LLM_AGENTS=true
```

Set `USE_LLM_AGENTS=false` for ML-only demos (no OpenRouter per poll).
