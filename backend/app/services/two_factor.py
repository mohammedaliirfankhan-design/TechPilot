# two-factor-version: 1
"""
Two-step sign-in: checking the second step, and the recovery codes.

The authenticator secret is on the user row (totp_secret). Recovery codes are
stored only as keyed hashes, so a copy of the database does not reveal them.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models.recovery_code import RecoveryCode
from app.models.user import User
from app.services import totp
from app.services.auth import JWT_SECRET_KEY

RECOVERY_CODE_COUNT = 8

# No 0/o/1/l/i: easy to read from paper.
_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
_CODE_LENGTH = 10

_SIX_DIGITS = re.compile(r"[0-9]{6}")


def _normalize(code: str) -> str:
    return re.sub(r"[\s-]", "", (code or "")).lower()


def _hash(code: str) -> str:
    key = (JWT_SECRET_KEY or "techaipilot").encode()
    return hmac.new(key, _normalize(code).encode(), hashlib.sha256).hexdigest()


def _new_code() -> str:
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(_CODE_LENGTH))
    return f"{raw[:5]}-{raw[5:]}"


def issue_recovery_codes(db: Session, user: User) -> list[str]:
    """Replace the user's recovery codes with a fresh set. Returns them in plain text, once."""
    # A code used a moment ago is still a pending change; write it before deleting the rows.
    db.flush()

    db.query(RecoveryCode).filter(RecoveryCode.user_id == user.id).delete(
        synchronize_session=False
    )

    codes = [_new_code() for _ in range(RECOVERY_CODE_COUNT)]

    for code in codes:
        db.add(RecoveryCode(user_id=user.id, code_hash=_hash(code)))

    return codes


def remaining_recovery_codes(db: Session, user: User) -> int:
    return (
        db.query(RecoveryCode)
        .filter(RecoveryCode.user_id == user.id, RecoveryCode.used_at.is_(None))
        .count()
    )


def _use_recovery_code(db: Session, user: User, code: str) -> bool:
    if len(_normalize(code)) != _CODE_LENGTH:
        return False

    wanted = _hash(code)
    row = None

    for candidate in (
        db.query(RecoveryCode)
        .filter(RecoveryCode.user_id == user.id, RecoveryCode.used_at.is_(None))
        .all()
    ):
        if hmac.compare_digest(candidate.code_hash, wanted):
            row = candidate

    if row is None:
        return False

    row.used_at = datetime.now(timezone.utc)
    return True


def check_second_factor(db: Session, user: User, code: str) -> str | None:
    """
    "app" if the code is a valid, unused code from the authenticator app,
    "recovery" if it is an unused recovery code, otherwise None.

    Changes are made on the session; the caller commits.
    """
    if not user.totp_secret:
        return None

    cleaned = (code or "").strip().replace(" ", "")

    if _SIX_DIGITS.fullmatch(cleaned):
        step = totp.verify(user.totp_secret, cleaned, last_step=user.totp_last_step)

        if step is None:
            return None

        user.totp_last_step = step
        return "app"

    if _use_recovery_code(db, user, code):
        return "recovery"

    return None