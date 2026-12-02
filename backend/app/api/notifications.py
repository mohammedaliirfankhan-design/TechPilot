"""
Email alert settings for the Notifications page.

Everyone in an account can see the settings (the owner's address is partly hidden
from non-owners); only the account OWNER can change them or send a test email.
"""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.database import get_db
from app.models.agent import Agent
from app.models.file_finding import FileFinding
from app.models.user import User
from app.services.device_alerts import start_device_alerts
from app.services.email_notify import EmailError, TooSoon, email_status, send_test_email
from app.services import file_reputation
from app.services.notification_settings import (
    SettingsError,
    get_settings,
    mask_email,
    owner_member,
    resolved_address,
    save_settings,
    validate_update,
)
from app.services.organization import get_user_default_organization


router = APIRouter(
    prefix="/api/v1/notifications",
    tags=["Notifications"],
)


# Check devices for firewall, dangerous-site and quiet-PC alerts in the background,
# for accounts whose owner switched those alerts on.
start_device_alerts()

# Check downloaded files against the public malware list, for accounts whose owner
# switched that on and only if the server has a key.
file_reputation.start_reputation_checker()


def _organization(db: Session, user: User):
    organization = get_user_default_organization(db, user)

    if organization is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This user is not part of an organization.",
        )

    return organization


def _owner_only(db: Session, organization_id: int, user: User) -> None:
    owner = owner_member(db, organization_id)

    if owner is None or owner[0] != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the account owner can change notification settings.",
        )


def _view(db: Session, organization_id: int, user: User) -> dict:
    settings = get_settings(db, organization_id)
    owner = owner_member(db, organization_id)
    can_edit = owner is not None and owner[0] == user.id
    address = resolved_address(db, organization_id, settings)
    mail = email_status()

    return {
        "settings": settings.public(),
        "can_edit": can_edit,
        # The owner sees their own addresses; everyone else sees them partly hidden.
        "login_email": owner[1] if (can_edit and owner) else mask_email(owner[1] if owner else None),
        "sends_to": address if can_edit else mask_email(address),
        "email": {
            "configured": mail["configured"],
            "last_sent_at": mail["last_sent_at"],
            "last_error": mail["last_error"] if can_edit else None,
        },
        "reputation": file_reputation.status_for(db, organization_id, settings.reputation_enabled, can_edit),
    }


@router.get("/settings")
def get_notification_settings(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _organization(db, current_user)
    return _view(db, organization.id, current_user)


@router.put("/settings")
def update_notification_settings(
    payload: dict = Body(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _organization(db, current_user)
    _owner_only(db, organization.id, current_user)

    try:
        updated = validate_update(get_settings(db, organization.id), payload)

    except SettingsError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(error),
        )

    save_settings(db, updated, current_user.id)
    return _view(db, organization.id, current_user)


@router.post("/test")
def send_notification_test_email(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Send a short test email to the account's alert address."""
    organization = _organization(db, current_user)
    _owner_only(db, organization.id, current_user)

    try:
        return send_test_email(organization.id)

    except TooSoon as error:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(error),
        )

    except EmailError as error:
        not_ready = not email_status()["configured"] or resolved_address(db, organization.id) is None

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST if not_ready else status.HTTP_502_BAD_GATEWAY,
            detail=str(error),
        )


@router.post("/reputation/test")
def test_reputation_connection(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Check that the server's MalwareBazaar key and connection work."""
    organization = _organization(db, current_user)
    _owner_only(db, organization.id, current_user)

    try:
        return file_reputation.test_connection()

    except file_reputation.TooSoon as error:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=str(error))

    except file_reputation.ReputationError as error:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(error))

@router.get("/whoami")
def whoami(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Who is signed in, and are they the account owner? Used by the console sidebar."""
    organization = _organization(db, current_user)
    owner = owner_member(db, organization.id)

    return {
        "email": current_user.email,
        "role": "owner" if owner is not None and owner[0] == current_user.id else "member",
    }

# A PC that has reported within this long counts as online.
ONLINE_WITHIN = timedelta(minutes=5)
RECENT_FINDINGS_HOURS = 24 * 7


@router.get("/overview")
def console_overview(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Small numbers for the console: which PCs are online, and how many findings are open.
    Used by the Home summary strip, the sidebar badges and the online dots.
    """
    organization = _organization(db, current_user)
    now = datetime.now(timezone.utc)

    agents = (
        db.query(Agent.device_id, Agent.last_seen)
        .filter(Agent.organization_id == organization.id, Agent.agent_token_hash.isnot(None))
        .all()
    )

    items = []

    for device_id, last_seen in agents:
        seen = None

        if last_seen is not None:
            seen = last_seen if last_seen.tzinfo else last_seen.replace(tzinfo=timezone.utc)

        items.append(
            {
                "device_id": device_id,
                "online": seen is not None and now - seen <= ONLINE_WITHIN,
                "last_seen": seen.isoformat() if seen else None,
            }
        )

    online = sum(1 for item in items if item["online"])

    open_findings = (
        db.query(FileFinding.severity, func.count(FileFinding.id))
        .filter(
            FileFinding.organization_id == organization.id,
            FileFinding.dismissed_at.is_(None),
            FileFinding.last_seen_at >= now - timedelta(hours=RECENT_FINDINGS_HOURS),
        )
        .group_by(FileFinding.severity)
        .all()
    )

    by_severity = {severity: count for severity, count in open_findings}

    return {
        "devices": {"total": len(items), "online": online, "offline": len(items) - online, "items": items},
        "findings": {"open": sum(by_severity.values()), "serious": by_severity.get("risk", 0)},
    }
