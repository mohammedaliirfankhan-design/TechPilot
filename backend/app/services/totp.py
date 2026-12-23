# totp-version: 1
"""
Time-based one-time codes (RFC 6238) for authenticator apps such as Google
Authenticator, Microsoft Authenticator and Authy. Standard library only.

6 digits, 30 seconds, SHA-1: the settings every authenticator app understands.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import struct
import time
from urllib.parse import quote

STEP_SECONDS = 30
DIGITS = 6
ISSUER = "TechAIPILOT"

_CODE = re.compile(r"[0-9]{6}")


def new_secret() -> str:
    """A fresh random secret, as the text an authenticator app expects (32 letters and digits)."""
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def _key(secret: str) -> bytes:
    cleaned = secret.strip().replace(" ", "").upper()
    return base64.b32decode(cleaned + "=" * (-len(cleaned) % 8))


def code_for_step(secret: str, step: int) -> str:
    digest = hmac.new(_key(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return f"{value % 10 ** DIGITS:0{DIGITS}d}"


def current_step(now: float | None = None) -> int:
    return int((time.time() if now is None else now) // STEP_SECONDS)


def verify(
    secret: str,
    code: str,
    last_step: int | None = None,
    now: float | None = None,
    window: int = 1,
) -> int | None:
    """
    The time step the code belongs to, or None if it is wrong.

    One step either side is accepted (phone clocks drift). A step that is not
    newer than last_step is refused, so a code that was already used cannot be
    used again.
    """
    code = (code or "").strip().replace(" ", "")

    if not _CODE.fullmatch(code):
        return None

    try:
        center = current_step(now)
        matched: int | None = None

        for step in range(center - window, center + window + 1):
            if hmac.compare_digest(code_for_step(secret, step), code):
                matched = step

    except (ValueError, TypeError):
        return None

    if matched is None:
        return None

    if last_step is not None and matched <= last_step:
        return None

    return matched


def otpauth_uri(secret: str, account: str) -> str:
    """The link that an authenticator app reads from the QR code."""
    label = quote(f"{ISSUER}:{account}", safe="")

    return (
        f"otpauth://totp/{label}?secret={secret}&issuer={quote(ISSUER)}"
        f"&algorithm=SHA1&digits={DIGITS}&period={STEP_SECONDS}"
    )