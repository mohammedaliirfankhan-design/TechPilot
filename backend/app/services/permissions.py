"""
Who may do what.

Three levels: Owner (3), Technician (2), Viewer (1).

  Viewer      looks only: devices, alerts, activity, reports.
  Technician  also works on PCs: shells, remote sessions, renaming, dismissing alerts.
  Owner       everything, including scripts, groups, settings, adding or removing PCs and the team.

These rules are applied to every request in one place (role_guard.py), so a new page cannot
forget them. Requests from the PC agent carry an agent token, not a sign-in token, and are
not touched here.
"""

import re

# permissions-version: 1

OWNER, TECHNICIAN, VIEWER = 3, 2, 1

LEVELS = {
    "OWNER": OWNER,
    "ADMIN": OWNER,
    "TECHNICIAN": TECHNICIAN,
    "VIEWER": VIEWER,
}

ROLE_NAMES = {OWNER: "Owner", TECHNICIAN: "Technician", VIEWER: "Viewer"}

# Roles that can be given to a teammate.
ASSIGNABLE_ROLES = ("TECHNICIAN", "VIEWER")


def level_of(role: str | None) -> int:
    """An unknown role is treated as Technician, the default of the database."""
    return LEVELS.get((role or "").strip().upper(), TECHNICIAN)


# (path pattern, methods or None for all, level needed). The first match wins.
_RULES: list[tuple[re.Pattern, tuple[str, ...] | None, int]] = [
    (re.compile(r"^/api/v1/team/me$"), None, VIEWER),
    (re.compile(r"^/api/v1/team(/|$)"), None, OWNER),
    (re.compile(r"^/api/v1/scripts(/|$)"), None, OWNER),
    (re.compile(r"^/api/v1/downloads(/|$)"), None, OWNER),
    (re.compile(r"^/api/v1/device-groups(/|$)"), ("POST", "PUT", "PATCH", "DELETE"), OWNER),
    (re.compile(r"^/api/v1/device-enrollments/?$"), ("POST",), OWNER),
    (re.compile(r"^/api/v1/agents/[^/]+$"), ("DELETE",), OWNER),
    (re.compile(r"^/api/v1/agents/[^/]+/(claim|enroll|rotate-token)$"), ("POST",), OWNER),
    (re.compile(r"^/api/v1/notifications(/|$)"), ("POST", "PUT", "PATCH", "DELETE"), OWNER),
    (re.compile(r"^/api/v1/(auth|account)(/|$)"), None, VIEWER),
]

_CHANGING = ("POST", "PUT", "PATCH", "DELETE")


def required_level(method: str, path: str) -> int:
    """The lowest level that may make this request. Anything outside /api/v1 is not restricted."""
    if not path.startswith("/api/v1/"):
        return 0

    method = method.upper()

    for pattern, methods, level in _RULES:
        if pattern.match(path) and (methods is None or method in methods):
            return level

    if method in _CHANGING:
        return TECHNICIAN

    return VIEWER