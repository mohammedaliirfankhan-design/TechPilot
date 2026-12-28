"""
The team: who can sign in to this account, and with which role.

Only the account owner manages the team. A teammate joins either by an invitation link
(sent by email and shown to the owner to copy) or by an account the owner creates with a
first password. The role decides what they may do; see services/permissions.py.
"""

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from html import escape

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.config import CORS_ORIGINS
from app.database import get_db
from app.models.organization_user import OrganizationUser
from app.models.team_invite import TeamInvite
from app.models.user import User
from app.schemas.auth import TokenResponse
from app.services import login_guard
from app.services.audit import record_audit_event
from app.services.auth import create_access_token, hash_password
from app.services.notification_settings import is_owner
from app.services.organization import get_user_default_organization
from app.services.permissions import ASSIGNABLE_ROLES, OWNER, ROLE_NAMES, level_of

# team-version: 1

router = APIRouter(prefix="/api/v1/team", tags=["Team"])
public_router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])

INVITE_DAYS = 7
MAX_MEMBERS = 50
MAX_OPEN_INVITES = 50


class MemberBody(BaseModel):
    email: EmailStr
    role: str = Field(max_length=30)
    password: str = Field(min_length=8, max_length=128)


class InviteBody(BaseModel):
    email: EmailStr
    role: str = Field(max_length=30)


class RoleBody(BaseModel):
    role: str = Field(max_length=30)


class PasswordBody(BaseModel):
    password: str = Field(min_length=8, max_length=128)


class AcceptBody(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=8, max_length=128)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)

    return value


def _role(value: str) -> str:
    role = (value or "").strip().upper()

    if role not in ASSIGNABLE_ROLES:
        raise HTTPException(
            status_code=422,
            detail="Choose Technician or Viewer.",
        )

    return role


def _owner_context(db: Session, user: User):
    organization = get_user_default_organization(db, user)

    if organization is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This user is not part of an organization.")

    if not is_owner(db, organization.id, user.id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the account owner can manage the team.")

    return organization


def _audit(db: Session, organization_id: int, actor_id: int | None, action: str, message: str, meta: dict) -> None:
    record_audit_event(
        db,
        organization_id=organization_id,
        user_id=actor_id,
        event_type=f"TEAM_{action}",
        category="ADMINISTRATION",
        action=action,
        resource_type="team",
        status="SUCCESS",
        risk_level="MEDIUM",
        message=message,
        event_metadata=meta,
    )


def _console_origin(request: Request) -> str | None:
    """The address of the console, for links in emails. Only an address the server already trusts."""
    origin = (request.headers.get("origin") or "").rstrip("/")

    if origin and origin in CORS_ORIGINS:
        return origin

    for allowed in CORS_ORIGINS:
        if "localhost" not in allowed and "127.0.0.1" not in allowed:
            return allowed.rstrip("/")

    return origin or None


def _send_invite_email(email: str, role: str, link: str, inviter: str) -> bool:
    """True if an email went out. A mail problem never stops the invitation: the owner can copy the link."""
    try:
        from app.services.email_notify import send_email

        name = ROLE_NAMES[level_of(role)]
        subject = "You are invited to TechAIPILOT"
        text = (
            f"{inviter} invited you to TechAIPILOT as a {name}.\n\n"
            f"Open this link to choose your password and join (valid for {INVITE_DAYS} days):\n{link}\n"
        )
        html = (
            f"<p>{escape(inviter)} invited you to TechAIPILOT as a <strong>{escape(name)}</strong>.</p>"
            f'<p><a href="{escape(link, quote=True)}">Choose your password and join</a> (valid for {INVITE_DAYS} days).</p>'
            f"<p>If the button does not work, copy this link:<br>{escape(link)}</p>"
        )
        send_email(subject, text, html, [email])
        return True
    except Exception:
        return False


def _members(db: Session, organization_id: int):
    return (
        db.query(OrganizationUser, User)
        .join(User, User.id == OrganizationUser.user_id)
        .filter(OrganizationUser.organization_id == organization_id)
        .order_by(OrganizationUser.id)
        .all()
    )


def _reusable_user(db: Session, email: str):
    """The account for this address, if it can be added to a team.

    None: no such account (a new one is created).
    A User: the person was removed from a team earlier and belongs to no team now, so the same login is reused.
    An address that is on any team already gives a 409.
    """
    user = db.query(User).filter(User.email == email).first()

    if user is None:
        return None

    if db.query(OrganizationUser).filter(OrganizationUser.user_id == user.id).first() is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists.")

    return user


def _member_row(db: Session, organization_id: int, user_id: int):
    row = (
        db.query(OrganizationUser, User)
        .join(User, User.id == OrganizationUser.user_id)
        .filter(OrganizationUser.organization_id == organization_id, OrganizationUser.user_id == user_id)
        .first()
    )

    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Team member not found.")

    return row


def _not_owner_or_self(db: Session, organization_id: int, actor: User, target_id: int) -> None:
    if target_id == actor.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You cannot change your own access.")

    if is_owner(db, organization_id, target_id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The account owner cannot be changed.")


@router.get("/me")
def me(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    organization = get_user_default_organization(db, current_user)

    if organization is None:
        return {"role": None, "email": current_user.email}

    link = (
        db.query(OrganizationUser)
        .filter(OrganizationUser.organization_id == organization.id, OrganizationUser.user_id == current_user.id)
        .first()
    )

    if is_owner(db, organization.id, current_user.id):
        role = "OWNER"
    else:
        role = "VIEWER" if level_of(link.role if link else None) == 1 else "TECHNICIAN"

    return {"role": role, "email": current_user.email}


@router.get("")
def team(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    organization = _owner_context(db, current_user)
    now = _now()

    members = []

    for link, user in _members(db, organization.id):
        owner = is_owner(db, organization.id, user.id)
        members.append(
            {
                "user_id": user.id,
                "email": user.email,
                "role": "OWNER" if owner else ("VIEWER" if level_of(link.role) == 1 else "TECHNICIAN"),
                "joined_at": _aware(link.created_at).isoformat() if link.created_at else None,
                "is_you": user.id == current_user.id,
                "active": bool(user.is_active),
            }
        )

    invites = (
        db.query(TeamInvite)
        .filter(
            TeamInvite.organization_id == organization.id,
            TeamInvite.accepted_at.is_(None),
            TeamInvite.revoked_at.is_(None),
        )
        .order_by(TeamInvite.id.desc())
        .all()
    )

    return {
        "members": members,
        "invites": [
            {
                "id": invite.id,
                "email": invite.email,
                "role": invite.role,
                "expires_at": _aware(invite.expires_at).isoformat(),
                "expired": _aware(invite.expires_at) <= now,
            }
            for invite in invites
        ],
    }


@router.post("/members", status_code=status.HTTP_201_CREATED)
def create_member(
    payload: MemberBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)
    role = _role(payload.role)
    email = payload.email.lower()

    returning = _reusable_user(db, email)

    if len(_members(db, organization.id)) >= MAX_MEMBERS:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"A team can have up to {MAX_MEMBERS} people.")

    if returning is not None:
        # Someone removed earlier, added again: same login, new first password.
        user = returning
        user.password_hash = hash_password(payload.password)
        user.is_active = True
    else:
        user = User(email=email, password_hash=hash_password(payload.password), is_active=True)
        db.add(user)

    db.flush()
    db.add(OrganizationUser(organization_id=organization.id, user_id=user.id, role=role))

    _audit(
        db,
        organization.id,
        current_user.id,
        "MEMBER_ADDED",
        f"Created an account for {email} as a {ROLE_NAMES[level_of(role)]}.",
        {"email": email, "role": role},
    )
    db.commit()

    return {"user_id": user.id, "email": email, "role": role}


@router.post("/invites", status_code=status.HTTP_201_CREATED)
def create_invite(
    payload: InviteBody,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)
    role = _role(payload.role)
    email = payload.email.lower()

    _reusable_user(db, email)

    open_invites = (
        db.query(TeamInvite)
        .filter(
            TeamInvite.organization_id == organization.id,
            TeamInvite.accepted_at.is_(None),
            TeamInvite.revoked_at.is_(None),
        )
        .all()
    )

    if len(open_invites) >= MAX_OPEN_INVITES:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Too many open invitations. Cancel some first.")

    # A new invitation to the same address replaces the old one.
    for old in open_invites:
        if old.email == email:
            old.revoked_at = _now()

    token = secrets.token_urlsafe(32)
    invite = TeamInvite(
        organization_id=organization.id,
        email=email,
        role=role,
        token_hash=_hash(token),
        created_by=current_user.id,
        created_at=_now(),
        expires_at=_now() + timedelta(days=INVITE_DAYS),
    )
    db.add(invite)
    db.flush()

    origin = _console_origin(request)
    link = f"{origin}/?invite={token}" if origin else f"?invite={token}"

    _audit(
        db,
        organization.id,
        current_user.id,
        "INVITE_SENT",
        f"Invited {email} as a {ROLE_NAMES[level_of(role)]}.",
        {"email": email, "role": role},
    )
    db.commit()

    emailed = _send_invite_email(email, role, link, current_user.email)

    return {"id": invite.id, "email": email, "role": role, "link": link, "emailed": emailed}


@router.delete("/invites/{invite_id}")
def cancel_invite(
    invite_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)

    invite = (
        db.query(TeamInvite)
        .filter(TeamInvite.id == invite_id, TeamInvite.organization_id == organization.id)
        .first()
    )

    if invite is None or invite.accepted_at is not None or invite.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invitation not found.")

    invite.revoked_at = _now()
    _audit(db, organization.id, current_user.id, "INVITE_CANCELLED", f"Cancelled the invitation for {invite.email}.", {"email": invite.email})
    db.commit()

    return {"status": "cancelled"}


@router.patch("/members/{user_id}")
def change_role(
    user_id: int,
    payload: RoleBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)
    role = _role(payload.role)
    _not_owner_or_self(db, organization.id, current_user, user_id)
    link, user = _member_row(db, organization.id, user_id)

    if link.role.upper() != role:
        before = link.role
        link.role = role
        _audit(
            db,
            organization.id,
            current_user.id,
            "ROLE_CHANGED",
            f"Changed {user.email} from {ROLE_NAMES[level_of(before)]} to {ROLE_NAMES[level_of(role)]}.",
            {"email": user.email, "from": before, "to": role},
        )
        db.commit()

    return {"user_id": user_id, "role": role}


@router.put("/members/{user_id}/password")
def set_password(
    user_id: int,
    payload: PasswordBody,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)
    _not_owner_or_self(db, organization.id, current_user, user_id)
    _, user = _member_row(db, organization.id, user_id)

    user.password_hash = hash_password(payload.password)
    _audit(db, organization.id, current_user.id, "PASSWORD_RESET", f"Set a new password for {user.email}.", {"email": user.email})
    db.commit()

    return {"status": "updated"}


@router.delete("/members/{user_id}")
def remove_member(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    organization = _owner_context(db, current_user)
    _not_owner_or_self(db, organization.id, current_user, user_id)
    link, user = _member_row(db, organization.id, user_id)

    # Taking the person out of the account is what stops their access; their sign-in token then fails everywhere.
    db.delete(link)
    _audit(db, organization.id, current_user.id, "MEMBER_REMOVED", f"Removed {user.email} from the team.", {"email": user.email})
    db.commit()

    return {"status": "removed"}


# ----------------------------------------------------------------------------- joining (no sign-in yet)


def _open_invite(db: Session, token: str) -> TeamInvite:
    invite = db.query(TeamInvite).filter(TeamInvite.token_hash == _hash(token.strip())).first()

    if (
        invite is None
        or invite.accepted_at is not None
        or invite.revoked_at is not None
        or _aware(invite.expires_at) <= _now()
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="This invitation is no longer valid. Ask the account owner for a new one.",
        )

    return invite


@public_router.get("/invite-info")
def invite_info(request: Request, token: str = Query(min_length=20, max_length=200), db: Session = Depends(get_db)):
    login_guard.check_register_allowed(request)
    invite = _open_invite(db, token)

    return {"email": invite.email, "role": invite.role}


@public_router.post("/accept-invite", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def accept_invite(payload: AcceptBody, request: Request, db: Session = Depends(get_db)):
    login_guard.check_register_allowed(request)
    invite = _open_invite(db, payload.token)

    returning = _reusable_user(db, invite.email)

    if returning is not None:
        # Someone removed earlier, invited again: same login, the password they choose now.
        user = returning
        user.password_hash = hash_password(payload.password)
        user.is_active = True
    else:
        user = User(email=invite.email, password_hash=hash_password(payload.password), is_active=True)
        db.add(user)

    db.flush()
    db.add(OrganizationUser(organization_id=invite.organization_id, user_id=user.id, role=invite.role))
    invite.accepted_at = _now()

    _audit(
        db,
        invite.organization_id,
        user.id,
        "INVITE_ACCEPTED",
        f"{user.email} joined as a {ROLE_NAMES[level_of(invite.role)]}.",
        {"email": user.email, "role": invite.role},
    )
    db.commit()
    db.refresh(user)

    return TokenResponse(access_token=create_access_token(user.id), user=user)