from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import threading

from api.routes import tasks, assets, reports
from services.task_service import TaskService
from db.session import init_db
from services.notification_service import NotificationService
from api.routes import alerts
from api.routes import water_state

from ingestion.mqtt_consumer import start_consumer

app = FastAPI(title="PHARMANET Asset Monitoring POC")

app.state.notification_service = NotificationService()

app.include_router(alerts.router, tags=["alerts"])

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/health")
def health():
    return {"status": "ok", "service": "homenet-water-poc"}

@app.on_event("startup")
def startup():
    init_db()

    thread = threading.Thread(target=start_consumer, daemon=True)
    thread.start()

app.include_router(tasks.router, tags=["tasks"])
app.include_router(assets.router, tags=["assets"])
app.include_router(reports.router, tags=["reports"])
app.include_router(water_state.router, tags=["water"])