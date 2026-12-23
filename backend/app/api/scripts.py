"""
Saved scripts for running one script on several PCs at once.

Only the account OWNER can use this: running a script on many PCs is powerful.
The console runs a script on each PC through the normal shell sessions, so every
command is also recorded on the Activity page. These endpoints keep the library of
saved scripts and add one audit entry when a bulk run starts.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.database import get_db
from app.models.saved_script import SavedScript
from app.models.user import User
from app.services.audit import record_audit_event
from app.services.notification_settings import is_owner
from app.services.organization import get_user_default_organization

# scripts-version: 1

router = APIRouter(
    prefix="/api/v1/scripts",
    tags=["Scripts"],
)

MAX_SCRIPTS = 100
MAX_BODY = 8192  # the same limit as one shell command
SHELLS = {"POWERSHELL", "CMD"}


class ScriptBody(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    shell_type: str = Field(default="POWERSHELL", max_length=20)
    body: str = Field(min_length=1, max_length=MAX_BODY)


class RunLogBody(BaseModel):
    name: str | None = Field(default=None, max_length=100)
    shell_type: str = Field(default="POWERSHELL", max_length=20)
    device_count: int = Field(ge=1, le=500)


def _owner_context(db: Session, user: User):
    organization = get_user_default_organization(db, user)

    if organization is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This user is not part of an organization.",
        )

    if not is_owner(db, organization.id, user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the account owner can use scripts.",
        )

    return organization


def _clean(payload: ScriptBody) -> tuple[str, str, str]:
    name = " ".join(payload.name.split())
    shell = payload.shell_type.strip().upper()
    body = payload.body.replace("\r\n", "\n").strip("\n")

    if not name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Give the script a name.")

    if shell not in SHELLS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported shell type. Use POWERSHELL or CMD.",
        )

    if not body.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The script is empty.")

    return name, shell, body


def _name_taken(db: Session, organization_id: int, name: str, except_id: int | None = None) -> bool:
    query = db.query(SavedScript.id).filter(
        SavedScript.organization_id == organization_id,
        func.lower(SavedScript.name) == name.lower(),
    )

    if except_id is not None:
        query = query.filter(SavedScript.id != except_id)

    return query.first() is not None


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _present(script: SavedScript) -> dict:
    return {
        "id": script.id,
        "name": script.name,
        "shell_type": script.shell_type,
        "body": script.body,
        "updated_at": _iso(script.updated_at),
    }


def _audit(db: Session, organization_id: int, user: User, action: str, script_id: int | None, name: str, message: str):
    record_audit_event(
        db,
        organization_id=organization_id,
        user_id=user.id,
        event_type=f"SCRIPT_{action}",
        category="ADMINISTRATION",
        action=action,
        resource_type="saved_script",
        resource_id=str(script_id) if script_id is not None else None,
        status="SUCCESS",
        risk_level="MEDIUM",
        message=message,
        event_metadata={"name": name},
    )


@router.get("")
def list_scripts(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)

    scripts = (
        db.query(SavedScript)
        .filter(SavedScript.organization_id == organization.id)
        .order_by(func.lower(SavedScript.name))
        .all()
    )

    return {"items": [_present(script) for script in scripts], "limit": MAX_SCRIPTS}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_script(
    payload: ScriptBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)
    name, shell, body = _clean(payload)

    count = db.query(func.count(SavedScript.id)).filter(SavedScript.organization_id == organization.id).scalar()

    if count >= MAX_SCRIPTS:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"You can keep up to {MAX_SCRIPTS} scripts. Delete one first.",
        )

    if _name_taken(db, organization.id, name):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A script with this name already exists.",
        )

    now = datetime.now(timezone.utc)
    script = SavedScript(
        organization_id=organization.id,
        name=name,
        shell_type=shell,
        body=body,
        created_by=current_user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(script)
    db.flush()

    _audit(db, organization.id, current_user, "CREATED", script.id, name, f'Script "{name}" was saved.')
    db.commit()
    db.refresh(script)

    return _present(script)


@router.put("/{script_id}")
def update_script(
    script_id: int,
    payload: ScriptBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)
    name, shell, body = _clean(payload)

    script = (
        db.query(SavedScript)
        .filter(SavedScript.id == script_id, SavedScript.organization_id == organization.id)
        .first()
    )

    if script is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script not found.")

    if _name_taken(db, organization.id, name, except_id=script.id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A script with this name already exists.",
        )

    script.name = name
    script.shell_type = shell
    script.body = body
    script.updated_at = datetime.now(timezone.utc)

    _audit(db, organization.id, current_user, "UPDATED", script.id, name, f'Script "{name}" was changed.')
    db.commit()
    db.refresh(script)

    return _present(script)


@router.delete("/{script_id}")
def delete_script(
    script_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)

    script = (
        db.query(SavedScript)
        .filter(SavedScript.id == script_id, SavedScript.organization_id == organization.id)
        .first()
    )

    if script is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Script not found.")

    name = script.name
    db.delete(script)

    _audit(db, organization.id, current_user, "DELETED", script_id, name, f'Script "{name}" was deleted.')
    db.commit()

    return {"status": "deleted", "id": script_id}


@router.post("/run-log", status_code=status.HTTP_201_CREATED)
def log_bulk_run(
    payload: RunLogBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """One audit entry when a run on several PCs starts. Each command is audited on its own as well."""

    organization = _owner_context(db, current_user)
    shell = payload.shell_type.strip().upper()

    if shell not in SHELLS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported shell type. Use POWERSHELL or CMD.",
        )

    label = f'"{payload.name}"' if payload.name else "a script"
    plural = "PC" if payload.device_count == 1 else "PCs"

    record_audit_event(
        db,
        organization_id=organization.id,
        user_id=current_user.id,
        event_type="BULK_SCRIPT_RUN",
        category="SECURITY",
        action="EXECUTE",
        resource_type="saved_script",
        status="SUCCESS",
        risk_level="HIGH",
        message=f"Started {label} on {payload.device_count} {plural}.",
        event_metadata={
            "name": payload.name,
            "shell_type": shell,
            "device_count": payload.device_count,
        },
    )
    db.commit()

    return {"status": "logged"}