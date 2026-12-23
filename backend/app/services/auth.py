from datetime import datetime, timedelta, timezone
import os

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError


password_hasher = PasswordHasher()

JWT_ALGORITHM = "HS256"

JWT_SECRET_KEY = os.getenv(
    "TECHPILOT_JWT_SECRET",
    "",
)

ACCESS_TOKEN_EXPIRE_MINUTES = int(
    os.getenv(
        "TECHPILOT_ACCESS_TOKEN_EXPIRE_MINUTES",
        "60",
    )
)


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(
    password: str,
    password_hash: str,
) -> bool:

    try:
        return password_hasher.verify(
            password_hash,
            password,
        )

    except VerifyMismatchError:
        return False


def create_access_token(
    user_id: int,
) -> str:

    if not JWT_SECRET_KEY:
        raise RuntimeError(
            "TECHPILOT_JWT_SECRET is not configured."
        )

    now = datetime.now(timezone.utc)

    expires_at = (
        now
        + timedelta(
            minutes=ACCESS_TOKEN_EXPIRE_MINUTES,
        )
    )

    payload = {
        "sub": str(user_id),
        "iat": now,
        "exp": expires_at,
    }

    return jwt.encode(
        payload,
        JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM,
    )


def decode_access_token(
    token: str,
) -> int | None:

    if not JWT_SECRET_KEY:
        raise RuntimeError(
            "TECHPILOT_JWT_SECRET is not configured."
        )

    try:

        payload = jwt.decode(
            token,
            JWT_SECRET_KEY,
            algorithms=[JWT_ALGORITHM],
        )

        if payload.get("typ"):
            # Short-lived tickets (second sign-in step, two-step setup) are not access tokens.
            return None

        subject = payload.get("sub")

        if not subject:
            return None

        return int(subject)

    except (
        jwt.InvalidTokenError,
        ValueError,
    ):
        return None


# ---------------------------------------------------------
# Short-lived tickets for two-step sign-in
# ---------------------------------------------------------

MFA_TICKET_MINUTES = 5
SETUP_TOKEN_MINUTES = 15


def _signed(payload: dict, minutes: int) -> str:
    if not JWT_SECRET_KEY:
        raise RuntimeError(
            "TECHPILOT_JWT_SECRET is not configured."
        )

    now = datetime.now(timezone.utc)

    return jwt.encode(
        {
            **payload,
            "iat": now,
            "exp": now + timedelta(minutes=minutes),
        },
        JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM,
    )


def _read(token: str, kind: str) -> dict | None:
    if not JWT_SECRET_KEY:
        raise RuntimeError(
            "TECHPILOT_JWT_SECRET is not configured."
        )

    try:
        payload = jwt.decode(
            token,
            JWT_SECRET_KEY,
            algorithms=[JWT_ALGORITHM],
        )

    except jwt.InvalidTokenError:
        return None

    return payload if payload.get("typ") == kind else None


def create_mfa_ticket(user_id: int) -> str:
    """Handed out after the password is right, when a code is still needed. Not an access token."""
    return _signed({"typ": "mfa", "uid": str(user_id)}, MFA_TICKET_MINUTES)


def decode_mfa_ticket(token: str) -> int | None:
    payload = _read(token, "mfa")

    try:
        return int(payload["uid"]) if payload else None
    except (KeyError, ValueError, TypeError):
        return None


def create_setup_token(user_id: int, secret: str) -> str:
    """Carries the new authenticator secret between 'show the QR code' and 'confirm a code'."""
    return _signed(
        {"typ": "mfa_setup", "uid": str(user_id), "sec": secret},
        SETUP_TOKEN_MINUTES,
    )


def decode_setup_token(token: str) -> tuple[int, str] | None:
    payload = _read(token, "mfa_setup")

    try:
        if payload and payload["sec"]:
            return int(payload["uid"]), str(payload["sec"])
    except (KeyError, ValueError, TypeError):
        pass

    return None