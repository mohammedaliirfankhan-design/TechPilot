"""
Put a PC into a named group (for example "Sales"), or take it out.

Anyone in the account can read the groups. Only the account owner can change them.
A group is just a label: it changes nothing about what a PC can do. Changes are
recorded on the Activity page.
"""

import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.database import get_db
from app.models.agent import Agent
from app.models.device_group import DeviceGroup
from app.models.user import User
from app.services.audit import record_audit_event
from app.services.notification_settings import is_owner
from app.services.organization import get_user_default_organization

# device-groups-version: 1

router = APIRouter(
    prefix="/api/v1/device-groups",
    tags=["Device groups"],
)

MAX_GROUP_LENGTH = 60
MAX_GROUPS = 50


class GroupBody(BaseModel):
    # Empty or null takes the PC out of its group.
    group_name: str | None = Field(default=None, max_length=200)


def clean_group(value: str | None) -> str | None:
    """One tidy line: no control characters, single spaces, at most 60 characters."""
    text = re.sub(r"[\x00-\x1f\x7f]+", " ", value or "")
    text = " ".join(text.split())

    if not text:
        return None

    if len(text) > MAX_GROUP_LENGTH:
        raise HTTPException(
            status_code=422,
            detail=f"Keep the group name to {MAX_GROUP_LENGTH} characters or fewer.",
        )

    return text


def _organization(db: Session, user: User):
    organization = get_user_default_organization(db, user)

    if organization is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This user is not part of an organization.",
        )

    return organization


@router.get("")
def list_groups(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _organization(db, current_user)

    rows = db.query(DeviceGroup).filter(DeviceGroup.organization_id == organization.id).all()

    return {"groups": {row.device_id: row.group_name for row in rows}}


@router.put("/{device_id}")
def set_group(
    device_id: str,
    payload: GroupBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _organization(db, current_user)

    if not is_owner(db, organization.id, current_user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the account owner can change groups.",
        )

    agent = (
        db.query(Agent)
        .filter(Agent.device_id == device_id, Agent.organization_id == organization.id)
        .first()
    )

    if agent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Device not found.")

    group = clean_group(payload.group_name)

    row = db.get(DeviceGroup, device_id)

    if row is not None and row.organization_id != organization.id:
        # A leftover from a PC that was enrolled elsewhere before.
        db.delete(row)
        db.flush()
        row = None

    previous = row.group_name if row is not None else None

    if group is not None:
        # "sales" and "Sales" are the same group: keep the spelling already in use.
        same = (
            db.query(DeviceGroup.group_name)
            .filter(
                DeviceGroup.organization_id == organization.id,
                func.lower(DeviceGroup.group_name) == group.lower(),
            )
            .first()
        )

        if same is not None:
            group = same[0]
        else:
            in_use = (
                db.query(func.count(func.distinct(DeviceGroup.group_name)))
                .filter(DeviceGroup.organization_id == organization.id)
                .scalar()
                or 0
            )

            if in_use >= MAX_GROUPS:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"You can have up to {MAX_GROUPS} groups. Reuse or empty an existing one first.",
                )

    if previous == group:
        return {"device_id": device_id, "group_name": group}

    if group is None:
        db.delete(row)
    elif row is None:
        db.add(
            DeviceGroup(
                device_id=device_id,
                organization_id=organization.id,
                group_name=group,
                updated_at=datetime.now(timezone.utc),
            )
        )
    else:
        row.group_name = group
        row.updated_at = datetime.now(timezone.utc)

    name = agent.display_name or agent.hostname or device_id

    record_audit_event(
        db,
        organization_id=organization.id,
        user_id=current_user.id,
        device_id=device_id,
        event_type="DEVICE_GROUP_CHANGED",
        category="DEVICES",
        action="SET_GROUP",
        resource_type="device",
        resource_id=device_id,
        status="SUCCESS",
        risk_level="LOW",
        message=f'Moved "{name}" to the group "{group}".' if group else f'Took "{name}" out of its group.',
        event_metadata={"from": previous, "to": group},
    )

    db.commit()

    return {"device_id": device_id, "group_name": group}