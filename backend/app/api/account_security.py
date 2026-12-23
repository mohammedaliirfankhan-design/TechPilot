# account-security-version: 1
"""
The Account security page: turn two-step sign-in on or off, get new recovery
codes, and see your own recent sign-ins. Everything here is about the signed-in
person's own account.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.database import get_db
from app.models.recovery_code import RecoveryCode
from app.models.sign_in_event import SignInEvent
from app.models.user import User
from app.services import login_guard, totp, two_factor
from app.services.auth import (
    create_setup_token,
    decode_setup_token,
    verify_password,
)


router = APIRouter(
    prefix="/api/v1/account/security",
    tags=["Account security"],
)

# Wrong codes and passwords on this page: 5 in 15 minutes, then 15 minutes of waiting.
# Counted separately from sign-in, so a typing mistake here never blocks signing in.
_attempts = login_guard._Limiter(
    login_guard.MAX_FAILS_PER_EMAIL,
    login_guard.WINDOW_SECONDS,
    login_guard.LOCK_SECONDS,
)


class EnableRequest(BaseModel):
    setup_token: str = Field(min_length=10, max_length=2000)
    code: str = Field(min_length=1, max_length=40)


class ConfirmRequest(BaseModel):
    password: str = Field(min_length=1, max_length=256)
    code: str = Field(min_length=1, max_length=40)


def _key(user: User) -> str:
    return f"security:{user.id}"


def _wait_if_locked(user: User) -> None:
    wait = _attempts.retry_after(_key(user))

    if wait:
        raise login_guard._too_many(wait, "wrong codes")


def _bad(user: User, message: str, code: int = status.HTTP_400_BAD_REQUEST) -> HTTPException:
    _attempts.record(_key(user))
    return HTTPException(status_code=code, detail=message)


@router.get("")
def get_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    events = (
        db.query(SignInEvent)
        .filter(SignInEvent.user_id == current_user.id)
        .order_by(SignInEvent.occurred_at.desc(), SignInEvent.id.desc())
        .limit(20)
        .all()
    )

    return {
        "two_factor_enabled": current_user.two_factor_enabled,
        "enabled_at": current_user.totp_enabled_at,
        "recovery_codes_left": (
            two_factor.remaining_recovery_codes(db, current_user)
            if current_user.two_factor_enabled
            else 0
        ),
        "sign_ins": [
            {
                "id": event.id,
                "at": event.occurred_at,
                "outcome": event.outcome,
                "browser": event.browser,
                "ip": event.ip,
                "new_device": event.new_device,
            }
            for event in events
        ],
    }


@router.post("/two-factor/setup")
def start_setup(
    current_user: User = Depends(get_current_user),
):
    """A new secret to put in the authenticator app. Nothing is switched on until it is confirmed."""
    if current_user.two_factor_enabled:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Two-step sign-in is already on.",
        )

    secret = totp.new_secret()

    return {
        "secret": secret,
        "otpauth_uri": totp.otpauth_uri(secret, current_user.email),
        "setup_token": create_setup_token(current_user.id, secret),
    }


@router.post("/two-factor/enable")
def enable(
    payload: EnableRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Check one code from the app, then switch on. Returns the recovery codes, this once."""
    if current_user.two_factor_enabled:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Two-step sign-in is already on.",
        )

    _wait_if_locked(current_user)

    setup = decode_setup_token(payload.setup_token)

    if setup is None or setup[0] != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This setup has expired. Start again.",
        )

    secret = setup[1]
    step = totp.verify(secret, payload.code)

    if step is None:
        raise _bad(
            current_user,
            "That code is not correct. Check the time on your phone and try the next code.",
        )

    current_user.totp_secret = secret
    current_user.totp_enabled_at = datetime.now(timezone.utc)
    current_user.totp_last_step = step

    codes = two_factor.issue_recovery_codes(db, current_user)
    db.commit()

    return {"enabled": True, "recovery_codes": codes}


def _confirm_password_and_code(
    db: Session,
    user: User,
    payload: ConfirmRequest,
) -> None:
    """Changing security settings needs the password and a current code (or a recovery code)."""
    if not user.two_factor_enabled:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Two-step sign-in is not on.",
        )

    _wait_if_locked(user)

    if not verify_password(payload.password, user.password_hash):
        raise _bad(user, "The password is not correct.")

    if two_factor.check_second_factor(db, user, payload.code) is None:
        db.rollback()
        raise _bad(user, "That code is not correct.")


@router.post("/two-factor/disable")
def disable(
    payload: ConfirmRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    _confirm_password_and_code(db, current_user, payload)

    current_user.totp_secret = None
    current_user.totp_enabled_at = None
    current_user.totp_last_step = None

    db.flush()

    db.query(RecoveryCode).filter(RecoveryCode.user_id == current_user.id).delete(
        synchronize_session=False
    )
    db.commit()

    return {"enabled": False}


@router.post("/two-factor/recovery-codes")
def new_recovery_codes(
    payload: ConfirmRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """A new set of recovery codes. The old ones stop working."""
    _confirm_password_and_code(db, current_user, payload)

    codes = two_factor.issue_recovery_codes(db, current_user)
    db.commit()

    return {"recovery_codes": codes}