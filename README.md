# PharmaNET — Smart Pharmaceutical Utility Operations POC

**Author:** Amogh D R

PharmaNET is a proof-of-concept for intelligent pharmaceutical utility operations at **BLD_001**. It connects live storage telemetry, demand forecasting, predictive equipment maintenance, and automated task assignment into a single supervisor workflow — surfaced on a mobile **Operations Hub** for leadership and floor teams.

---

## What This System Does

| Capability | Description |
|------------|-------------|
| **Live monitoring** | Four storage units (PW, WFI, Solvent, Nitrogen) and linked pumps/compressor |
| **Demand forecasting** | 24-hour outlook per tank (Prophet) |
| **Predictive maintenance** | Equipment risk from vibration, temperature, and ML (XGBoost) |
| **Supervisor orchestration** | Alerts, tasks, technician routing, AI summaries |
| **Mobile operations UI** | Dashboard, Details, Tasks, Alerts, History |

**Business outcome:** Detect inventory or equipment problems early → forecast impact → generate work orders and technician assignments before production is disrupted.

---

## Site Assets (BLD_001)

| Storage | ID | Type | Linked equipment |
|---------|-----|------|------------------|
| Purified Water | T001 | PW | P001 |
| WFI | T002 | WFI | P002 |
| Solvent | T003 | SOLVENT | P003 |
| Nitrogen | T004 | NITROGEN | C001 (compressor) |

Grid layout is fixed **T001 → T004** (top row, then bottom row). Equipment is shown in order **P001, P002, P003, C001**.

---

## Architecture

```
┌─────────────────┐     MQTT (~3s)      ┌──────────────────────────────┐
│ IoT Simulator   │ ──────────────────► │ HiveMQ (homenet/*)           │
│ simulator.py    │                     └──────────────┬───────────────┘
└─────────────────┘                                    │
                                                       ▼
┌─────────────────┐     POST /water/run   ┌──────────────────────────────┐
│ Expo Mobile App │ ◄──── every 10s ─────►│ FastAPI (api.main)           │
│ water-app       │                       │  • MQTT consumer (embedded)  │
└─────────────────┘                       │  • Asset / task / notify DB  │
        │                                 └──────────────┬───────────────┘
        │                                                │
        │                                                ▼
        │                                 ┌──────────────────────────────┐
        │                                 │ Orchestrator + Supervisor    │
        │                                 │  • Forecast agent (Prophet)  │
        │                                 │  • Maintenance (XGBoost)     │
        │                                 │  • LangGraph routing (LLM)   │
        │                                 │  • Tasks + notifications     │
        │                                 └──────────────────────────────┘
        │
        └── Dashboard · Details · Tasks · Alerts · History
```

### Data flow (one poll cycle)

1. **Simulator** publishes tank/pump telemetry to MQTT.
2. **API consumer** (started with `uvicorn`) updates in-memory `latest_state`.
3. **Mobile app** calls `POST /water/run` every ~10 seconds.
4. **Orchestrator** runs forecast + maintenance models, supervisor decisions, task/notification creation.
5. **UI** renders `multi_tank_insights`, `multi_forecasts`, `multi_maintenance`, `alerts`, `tasks`, `ai_summary`.

> You do **not** need a separate `mqtt_consumer.py` process when using `api.main` — the consumer starts on API startup.

---

## Technology Stack

| Layer | Technology |
|-------|------------|
| **API** | FastAPI, Uvicorn, SQLAlchemy |
| **Messaging** | MQTT (Paho), HiveMQ public broker |
| **Forecasting** | Prophet (`models/demand_forecast/`) |
| **Predictive maintenance** | XGBoost (`models/predictive_maintenance/`) |
| **Agents** | LangGraph workflow, OpenRouter LLM (optional) |
| **Mobile** | Expo SDK 54, React Native, Expo Router |
| **Data** | CSV samples + realtime append files under `data/` |

---

## Prerequisites

- **Python** 3.10+ (3.12 tested)
- **Node.js** 18+ and npm
- **Expo Go** on phone (same Wi‑Fi as dev PC)
- Optional: **OpenRouter API key** for LLM-enhanced agent narratives

---

## Quick Start (Windows PowerShell)

### 1. Clone and install backend

```powershell
cd D:\homenet-smart-residential
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 2. Backend environment

Copy the example env and edit as needed:

```powershell
copy .env.example .env
```

```env
OPENROUTER_API_KEY=sk-or-...    # optional for LLM agents
USE_LLM_AGENTS=true              # set false for ML-only demos
```

### 3. Terminal 1 — API (with embedded MQTT consumer)

```powershell
cd D:\homenet-smart-residential
.\.venv\Scripts\Activate.ps1
python -m uvicorn api.main:app --reload --host 0.0.0.0 --port 8000
```

Health check:

```powershell
curl http://127.0.0.1:8000/health
```

API docs: `http://127.0.0.1:8000/docs`

### 4. Terminal 2 — Live telemetry simulator

```powershell
cd D:\homenet-smart-residential
.\.venv\Scripts\Activate.ps1
python ingestion/simulator.py
```

You should see `Tank updated` / `Pump updated` in the API terminal every few seconds.

### 5. Terminal 3 — Mobile app

Get your **Wi‑Fi** IPv4 (not WSL/Hyper‑V adapters):

```powershell
ipconfig
```

Look under **Wireless LAN adapter Wi-Fi** (e.g. `192.168.0.100`).

```powershell
cd D:\homenet-smart-residential\water-app
copy .env.example .env
```

Edit `water-app/.env`:

```env
EXPO_PUBLIC_API_URL=http://192.168.0.100:8000
```

Install and start Expo in **LAN** mode:

```powershell
npm install
$env:REACT_NATIVE_PACKAGER_HOSTNAME="192.168.0.100"
npx expo start --lan -c
```

Confirm Metro shows `exp://192.168.0.100:8081` — **not** `127.0.0.1`.

Scan the QR code with **Expo Go**.

**Phone browser test (optional):** open `http://192.168.0.100:8000/docs` on the phone to verify API reachability.

---

## Mobile App Tabs

| Tab | Purpose |
|-----|---------|
| **Dashboard** | Operations Hub — storage grid, equipment, predictive insights, operations accordion |
| **Tasks** | Supervisor-generated work orders and technician assignments |
| **Alerts** | Operational timeline from alerts and tasks |
| **History** | Snapshot and task audit trail |
| **Details** | Executive Site Intelligence — status summary, storage forecast, equipment diagnostics |

### Demo controls (Dashboard)

| Toggle | Purpose |
|--------|---------|
| **Workflow demo** | Shows task assignment lifecycle (Created → Dispatch → In Progress → Completed) and expands Operations |
| **Alert notifications** | Shows understandable popups for low storage / equipment risk with technician assignments (only when new issues appear) |

---

## Main API Endpoint

```http
POST /water/run?building_id=BLD_001&mode=latest&tank_mode=latest&pump_mode=latest
```

Key response fields used by the mobile UI:

| Field | Description |
|-------|-------------|
| `multi_tank_insights` | Per-tank level, state, type |
| `multi_forecasts` | 24h demand, recommendation |
| `multi_maintenance` | Per-pump risk, vibration, temperature, signals |
| `multi_pump_insights` | Live pump telemetry |
| `alerts` | Supervisor-generated alerts |
| `tasks` / `created_tasks` | Work orders |
| `technician_assignment` / `technician_assignments` | Routing |
| `ai_summary` | Executive narrative |

Other endpoints: `/health`, `/tasks`, `/forecast/BLD_001`, `/docs`.

---

## Project Structure

```text
homenet-smart-residential/
├── api/                    # FastAPI app + routes
├── agents/                 # Orchestrator, forecast, maintenance, LangGraph
├── models/
│   ├── demand_forecast/    # Prophet train + predict
│   └── predictive_maintenance/  # XGBoost train + predict
├── services/               # Assets, tasks, notifications, technicians
├── ingestion/
│   ├── simulator.py        # MQTT telemetry publisher (run for live demo)
│   └── mqtt_consumer.py    # Used by api.main (do not run separately)
├── data/
│   ├── samples/            # CSV seed data
│   └── realtime/           # Append-only runtime CSVs
├── water-app/              # Expo React Native mobile UI
│   ├── app/(tabs)/         # Dashboard, Tasks, Alerts, History, Details
│   ├── services/api.ts     # Supervisor client + UI helpers
│   └── .env                # EXPO_PUBLIC_API_URL (not committed)
├── docs/DEMO_RUNBOOK.md    # Short demo checklist
├── requirements.txt
└── .env                    # Backend secrets (not committed)
```

---

## Leadership Demo (5–8 min)

1. **Dashboard** — live tank animation; open Storage and Equipment accordions.
2. **Alert notifications** ON — show low Solvent/Nitrogen or equipment risk with assigned technician.
3. **Workflow demo** ON — show operational response stages; scroll to **Operations**.
4. **Details** — Site Status summary, per-tank forecast, equipment in P001→C001 order.
5. **Tasks** — open work orders tied to assets and technicians.

See `docs/DEMO_RUNBOOK.md` for a condensed checklist.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Expo QR → "Something went wrong" | Use `npx expo start --lan -c`; QR must show your Wi‑Fi IP, not `127.0.0.1` |
| Wrong Metro IP (Hyper‑V) | Set `$env:REACT_NATIVE_PACKAGER_HOSTNAME="192.168.x.x"` before expo start |
| App loads but 0% / no data | Update `water-app/.env` with correct Wi‑Fi IP; API must use `--host 0.0.0.0` |
| Tanks frozen | Ensure **simulator** is running; restart API if no MQTT logs |
| Phone can't reach API | Same Wi‑Fi; allow Python/Node through Windows Firewall (ports 8000, 8081) |
| LLM errors on poll | Set `USE_LLM_AGENTS=false` in root `.env` for ML-only demo |

---

## Optional Branding

Place a company logo at:

`water-app/assets/images/pharmanet-logo.png`

---

## License & Attribution

Proof-of-concept for pharmaceutical utility operations research and demonstration.

**Author:** Amogh D R
