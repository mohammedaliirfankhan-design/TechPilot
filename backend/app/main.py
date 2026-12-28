from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import models
from app.api.agents import router as agents_router
from app.api.telemetry import router as telemetry_router
from app.api.remote import router as remote_router
from app.api.auth import router as auth_router
from app.config import CORS_ORIGINS
from app.api.organizations import router as organizations_router
from app.api.device_enrollment import router as device_enrollment_router
from app.api.network_security import router as network_security_router
from app.api.file_security import router as file_security_router
from app.api.notifications import router as notifications_router
from app.api import shell
from app.api.downloads import router as downloads_router
from app.api.account_security import router as account_security_router
from app.api.activity import router as activity_router
from app.api.team import router as team_router, public_router as team_public_router
from app.services.role_guard import RoleGuard
from app.api.device_groups import router as device_groups_router
from app.api.scripts import router as scripts_router


app = FastAPI(
    title="TechAIPILOT API",
    description="Intelligent IT Operations & Secure Remote Support Platform",
    version="0.1.0",
)

# Added before CORS so that its error answers also carry the CORS headers.
app.add_middleware(RoleGuard)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(agents_router)
app.include_router(telemetry_router)
app.include_router(network_security_router)
app.include_router(file_security_router)
app.include_router(notifications_router)
app.include_router(remote_router)
app.include_router(auth_router)
app.include_router(organizations_router)
app.include_router(device_enrollment_router)
app.include_router(shell.router)
app.include_router(downloads_router)
app.include_router(account_security_router)
app.include_router(activity_router)
app.include_router(team_router)
app.include_router(team_public_router)
app.include_router(device_groups_router)
app.include_router(scripts_router)

@app.get("/")
def root():
    return {
        "product": "TechAIPILOT",
        "status": "online",
        "version": "0.1.0",
    }


@app.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": "TechAIPILOT API",
    }