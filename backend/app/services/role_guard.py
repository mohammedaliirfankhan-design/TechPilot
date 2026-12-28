"""Applies the rules of permissions.py to every request that carries a sign-in token."""

import json

from starlette.concurrency import run_in_threadpool

from app.database import SessionLocal
from app.models.organization import Organization
from app.models.organization_user import OrganizationUser
from app.services.auth import decode_access_token
from app.services.notification_settings import owner_member
from app.services.permissions import OWNER, ROLE_NAMES, level_of, required_level

# role-guard-version: 1


def _level_for(user_id: int) -> int | None:
    """The user's level in their one active organization, or None if they have none."""
    db = SessionLocal()

    try:
        rows = (
            db.query(OrganizationUser.role, OrganizationUser.organization_id)
            .join(Organization, Organization.id == OrganizationUser.organization_id)
            .filter(OrganizationUser.user_id == user_id, Organization.status == "ACTIVE")
            .all()
        )

        if len(rows) != 1:
            # No organization, or several: the endpoints decide, as before.
            return None

        role, organization_id = rows[0]

        # The account owner as the rest of the app sees them (also an old account with no OWNER role).
        owner = owner_member(db, organization_id)

        if owner is not None and owner[0] == user_id:
            return OWNER

        return level_of(role)
    finally:
        db.close()


class RoleGuard:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] == "OPTIONS":
            await self.app(scope, receive, send)
            return

        needed = required_level(scope["method"], scope["path"])

        if needed <= 1:
            await self.app(scope, receive, send)
            return

        header = b""

        for key, value in scope.get("headers", []):
            if key == b"authorization":
                header = value
                break

        text = header.decode("latin-1")

        if not text.lower().startswith("bearer "):
            await self.app(scope, receive, send)
            return

        try:
            user_id = decode_access_token(text[7:].strip())
        except Exception:
            user_id = None

        if user_id is None:
            # Not a sign-in token (for example a PC agent): not decided here.
            await self.app(scope, receive, send)
            return

        level = await run_in_threadpool(_level_for, user_id)

        if level is None or level >= needed:
            await self.app(scope, receive, send)
            return

        message = (
            f"Your role ({ROLE_NAMES.get(level, 'Viewer')}) cannot do this. "
            "Ask the account owner if you need it."
        )
        body = json.dumps({"detail": message}).encode()

        await send(
            {
                "type": "http.response.start",
                "status": 403,
                "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
            }
        )
        await send({"type": "http.response.body", "body": body})