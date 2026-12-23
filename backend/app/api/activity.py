"""
Activity page: the audit trail of the account, and the history of remote shell
sessions with every command that was run in them.

Everyone in an account can read its audit events. Shell sessions are private to the
person who opened them, except that the account OWNER can read all of them.
"""

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.database import get_db
from app.models.agent import Agent
from app.models.audit_event import AuditEvent
from app.models.shell_command import ShellCommand
from app.models.shell_session import ShellSession
from app.models.user import User
from app.services.notification_settings import is_owner
from app.services.organization import get_user_default_organization

# activity-version: 1

router = APIRouter(
    prefix="/api/v1/activity",
    tags=["Activity"],
)

# Long outputs are cut so one noisy command cannot make the page huge.
MAX_OUTPUT_CHARS = 20000
MAX_COMMANDS_PER_SESSION = 500


def _organization(db: Session, user: User):
    organization = get_user_default_organization(db, user)

    if organization is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This user is not part of an organization.",
        )

    return organization


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _device_names(db: Session, device_ids: set[str]) -> dict[str, str]:
    if not device_ids:
        return {}

    rows = db.query(Agent).filter(Agent.device_id.in_(device_ids)).all()
    return {row.device_id: (row.display_name or row.hostname or row.device_id) for row in rows}


def _cut(text: str | None) -> tuple[str | None, bool]:
    if text is None:
        return None, False

    if len(text) <= MAX_OUTPUT_CHARS:
        return text, False

    return text[:MAX_OUTPUT_CHARS], True


@router.get("/events")
def list_events(
    limit: int = Query(default=50, ge=1, le=100),
    before_id: int | None = Query(default=None, ge=1),
    category: str | None = Query(default=None, max_length=30),
    risk: str | None = Query(default=None, max_length=20),
    device_id: str | None = Query(default=None, max_length=128),
    q: str | None = Query(default=None, max_length=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _organization(db, current_user)

    base = db.query(AuditEvent).filter(AuditEvent.organization_id == organization.id)

    categories = [
        row[0]
        for row in db.query(AuditEvent.category)
        .filter(AuditEvent.organization_id == organization.id)
        .distinct()
        .order_by(AuditEvent.category)
        .all()
    ]

    query = base

    if category:
        query = query.filter(AuditEvent.category == category.upper())

    if risk:
        query = query.filter(AuditEvent.risk_level == risk.upper())

    if device_id:
        query = query.filter(AuditEvent.device_id == device_id)

    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        query = query.filter(
            or_(
                func.lower(AuditEvent.message).like(like),
                func.lower(AuditEvent.event_type).like(like),
            )
        )

    if before_id is not None:
        query = query.filter(AuditEvent.id < before_id)

    rows = query.order_by(AuditEvent.id.desc()).limit(limit + 1).all()
    has_more = len(rows) > limit
    rows = rows[:limit]

    user_ids = {row.user_id for row in rows if row.user_id is not None}
    emails = (
        {u.id: u.email for u in db.query(User).filter(User.id.in_(user_ids)).all()}
        if user_ids
        else {}
    )
    names = _device_names(db, {row.device_id for row in rows if row.device_id})

    return {
        "items": [
            {
                "id": row.id,
                "at": _iso(row.created_at),
                "event_type": row.event_type,
                "category": row.category,
                "action": row.action,
                "status": row.status,
                "risk": row.risk_level,
                "message": row.message,
                "device_id": row.device_id,
                "device_name": names.get(row.device_id) if row.device_id else None,
                "actor": emails.get(row.user_id) if row.user_id is not None else None,
            }
            for row in rows
        ],
        "next_before_id": rows[-1].id if rows and has_more else None,
        "categories": categories,
    }


def _visible_sessions(db: Session, organization_id: int, user: User):
    query = db.query(ShellSession).filter(ShellSession.organization_id == organization_id)

    if not is_owner(db, organization_id, user.id):
        query = query.filter(ShellSession.user_id == user.id)

    return query


@router.get("/shell-sessions")
def list_shell_sessions(
    limit: int = Query(default=25, ge=1, le=100),
    before_id: int | None = Query(default=None, ge=1),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _organization(db, current_user)
    owner = is_owner(db, organization.id, current_user.id)

    query = _visible_sessions(db, organization.id, current_user)

    if before_id is not None:
        query = query.filter(ShellSession.id < before_id)

    rows = query.order_by(ShellSession.id.desc()).limit(limit + 1).all()
    has_more = len(rows) > limit
    rows = rows[:limit]

    session_ids = [row.id for row in rows]
    counts = (
        dict(
            db.query(ShellCommand.session_id, func.count(ShellCommand.id))
            .filter(ShellCommand.session_id.in_(session_ids))
            .group_by(ShellCommand.session_id)
            .all()
        )
        if session_ids
        else {}
    )
    user_ids = {row.user_id for row in rows}
    emails = (
        {u.id: u.email for u in db.query(User).filter(User.id.in_(user_ids)).all()}
        if user_ids
        else {}
    )
    names = _device_names(db, {row.device_id for row in rows})

    return {
        "items": [
            {
                "id": row.id,
                "device_id": row.device_id,
                "device_name": names.get(row.device_id, row.device_id),
                "user": emails.get(row.user_id),
                "shell_type": row.shell_type,
                "status": row.status,
                "started_at": _iso(row.started_at),
                "ended_at": _iso(row.ended_at),
                "command_count": int(counts.get(row.id, 0)),
            }
            for row in rows
        ],
        "next_before_id": rows[-1].id if rows and has_more else None,
        "sees_all": owner,
    }


@router.get("/shell-sessions/{session_id}")
def get_shell_session_history(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _organization(db, current_user)

    session = (
        _visible_sessions(db, organization.id, current_user)
        .filter(ShellSession.id == session_id)
        .first()
    )

    if session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Shell session not found.",
        )

    commands = (
        db.query(ShellCommand)
        .filter(ShellCommand.session_id == session.id)
        .order_by(ShellCommand.id.asc())
        .limit(MAX_COMMANDS_PER_SESSION + 1)
        .all()
    )
    truncated_list = len(commands) > MAX_COMMANDS_PER_SESSION
    commands = commands[:MAX_COMMANDS_PER_SESSION]

    items = []

    for command in commands:
        stdout, stdout_cut = _cut(command.stdout)
        stderr, stderr_cut = _cut(command.stderr)

        items.append(
            {
                "id": command.id,
                "command": command.command,
                "status": command.status,
                "exit_code": command.exit_code,
                "created_at": _iso(command.created_at),
                "started_at": _iso(command.started_at),
                "completed_at": _iso(command.completed_at),
                "stdout": stdout,
                "stderr": stderr,
                "output_cut": stdout_cut or stderr_cut,
            }
        )

    owner_user = db.get(User, session.user_id)
    names = _device_names(db, {session.device_id})

    return {
        "id": session.id,
        "device_id": session.device_id,
        "device_name": names.get(session.device_id, session.device_id),
        "user": owner_user.email if owner_user else None,
        "shell_type": session.shell_type,
        "status": session.status,
        "started_at": _iso(session.started_at),
        "ended_at": _iso(session.ended_at),
        "commands": items,
        "commands_cut": truncated_list,
    }