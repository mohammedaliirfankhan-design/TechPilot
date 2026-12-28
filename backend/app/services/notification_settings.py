# notification-settings-version: 5
"""
Who gets alert emails, which kinds, and when "working hours" apply.

Rules of the design:
  - Alerts go to the ACCOUNT OWNER only (or to the address the owner chose).
  - Everything is OFF until the owner switches it on.
  - Only the owner can change the settings.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone, tzinfo
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.models.notification_settings import NotificationSettings
from app.models.organization_user import OrganizationUser
from app.models.user import User

CATEGORIES = ("files", "firewall", "websites", "offline", "resources", "network")

# Which kind of alert each finding rule belongs to.
RULE_CATEGORY = {
    "risky_download": "files",
    "usb_program_copied": "files",
    "usb_bulk_copy": "files",
    "known_malware": "files",
    "firewall_off": "firewall",
    "dangerous_site": "websites",
    "device_offline": "offline",
    "device_online": "offline",
    "high_disk": "resources",
    "high_cpu": "resources",
    "high_memory": "resources",
    "new_port": "network",
}

DEFAULT_TIMEZONE = "Asia/Kolkata"
DEFAULT_WORK_DAYS = (1, 2, 3, 4, 5)
DEFAULT_WORK_START = "09:00"
DEFAULT_WORK_END = "19:00"
DEFAULT_OFFLINE_MINUTES = 120
OFFLINE_MINUTES_RANGE = (30, 720)
RESOURCE_PERCENT_RANGE = (50, 99)
RESOURCE_MINUTES_RANGE = (5, 60)
DEFAULT_RESOURCE_PERCENT = 90
DEFAULT_RESOURCE_MINUTES = 10

_EMAIL_RE = re.compile(r"^[^@\s,;<>\"'()\[\]\\]+@[^@\s,;<>\"'()\[\]\\]+\.[^@\s,;<>\"'()\[\]\\]+$")
_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


class SettingsError(ValueError):
    """The submitted settings are not acceptable. The message is safe to show."""


@dataclass
class Settings:
    organization_id: int
    email_enabled: bool = False
    notify_email: str | None = None
    categories: dict[str, bool] = field(default_factory=lambda: {c: False for c in CATEGORIES})
    timezone: str = DEFAULT_TIMEZONE
    work_days: tuple[int, ...] = DEFAULT_WORK_DAYS
    work_start: str = DEFAULT_WORK_START
    work_end: str = DEFAULT_WORK_END
    offline_minutes: int = DEFAULT_OFFLINE_MINUTES
    reputation_enabled: bool = False
    signin_alerts_enabled: bool = False
    resource_disk_percent: int = DEFAULT_RESOURCE_PERCENT
    resource_cpu_percent: int = DEFAULT_RESOURCE_PERCENT
    resource_memory_percent: int = DEFAULT_RESOURCE_PERCENT
    resource_minutes: int = DEFAULT_RESOURCE_MINUTES

    def zone(self) -> tzinfo:
        try:
            return ZoneInfo(self.timezone)
        except Exception:
            # Time zone data missing on the server: fall back to India time
            # for the default, UTC for anything else. Never crash an alert run.
            if self.timezone == DEFAULT_TIMEZONE:
                return timezone(timedelta(hours=5, minutes=30))
            return timezone.utc

    def public(self) -> dict:
        return {
            "email_enabled": self.email_enabled,
            "notify_email": self.notify_email,
            "categories": dict(self.categories),
            "timezone": self.timezone,
            "work_days": list(self.work_days),
            "work_start": self.work_start,
            "work_end": self.work_end,
            "offline_minutes": self.offline_minutes,
            "reputation_enabled": self.reputation_enabled,
            "signin_alerts_enabled": self.signin_alerts_enabled,
            "resource_disk_percent": self.resource_disk_percent,
            "resource_cpu_percent": self.resource_cpu_percent,
            "resource_memory_percent": self.resource_memory_percent,
            "resource_minutes": self.resource_minutes,
        }


# ---------------------------------------------------------
# Reading and writing
# ---------------------------------------------------------

def _from_row(row: NotificationSettings) -> Settings:
    days = tuple(sorted({int(d) for d in (row.work_days or "").split(",") if d.strip().isdigit()}))
    return Settings(
        organization_id=row.organization_id,
        email_enabled=bool(row.email_enabled),
        notify_email=row.notify_email or None,
        categories={
            "files": bool(row.cat_files),
            "firewall": bool(row.cat_firewall),
            "websites": bool(row.cat_websites),
            "offline": bool(row.cat_offline),
            "resources": bool(row.cat_resources),
            "network": bool(row.cat_network),
        },
        timezone=row.timezone or DEFAULT_TIMEZONE,
        work_days=days or DEFAULT_WORK_DAYS,
        work_start=row.work_start or DEFAULT_WORK_START,
        work_end=row.work_end or DEFAULT_WORK_END,
        offline_minutes=row.offline_minutes or DEFAULT_OFFLINE_MINUTES,
        reputation_enabled=bool(row.reputation_enabled),
        signin_alerts_enabled=bool(row.signin_alerts_enabled),
        resource_disk_percent=row.resource_disk_percent or DEFAULT_RESOURCE_PERCENT,
        resource_cpu_percent=row.resource_cpu_percent or DEFAULT_RESOURCE_PERCENT,
        resource_memory_percent=row.resource_memory_percent or DEFAULT_RESOURCE_PERCENT,
        resource_minutes=row.resource_minutes or DEFAULT_RESOURCE_MINUTES,
    )


def get_settings(db: Session, organization_id: int) -> Settings:
    """The account's settings; everything off if the owner never saved any."""

    row = db.get(NotificationSettings, organization_id)
    if row is None:
        return Settings(organization_id=organization_id)
    return _from_row(row)


def _minutes(value: str) -> int:
    hours, minutes = value.split(":")
    return int(hours) * 60 + int(minutes)


def validate_update(current: Settings, payload: dict) -> Settings:
    """Merge a (possibly partial) update into the current settings and check it as a whole."""

    if not isinstance(payload, dict):
        raise SettingsError("The settings must be sent as an object.")

    new = Settings(
        organization_id=current.organization_id,
        email_enabled=current.email_enabled,
        notify_email=current.notify_email,
        categories=dict(current.categories),
        timezone=current.timezone,
        work_days=current.work_days,
        work_start=current.work_start,
        work_end=current.work_end,
        offline_minutes=current.offline_minutes,
        reputation_enabled=current.reputation_enabled,
        signin_alerts_enabled=current.signin_alerts_enabled,
        resource_disk_percent=current.resource_disk_percent,
        resource_cpu_percent=current.resource_cpu_percent,
        resource_memory_percent=current.resource_memory_percent,
        resource_minutes=current.resource_minutes,
    )

    if "email_enabled" in payload:
        if not isinstance(payload["email_enabled"], bool):
            raise SettingsError("Email alerts must be switched on or off.")
        new.email_enabled = payload["email_enabled"]

    if "reputation_enabled" in payload:
        if not isinstance(payload["reputation_enabled"], bool):
            raise SettingsError("The malware check must be switched on or off.")
        new.reputation_enabled = payload["reputation_enabled"]

    if "signin_alerts_enabled" in payload:
        if not isinstance(payload["signin_alerts_enabled"], bool):
            raise SettingsError("Sign-in alerts must be switched on or off.")
        new.signin_alerts_enabled = payload["signin_alerts_enabled"]

    if "notify_email" in payload:
        value = payload["notify_email"]
        if value is None or (isinstance(value, str) and not value.strip()):
            new.notify_email = None
        elif isinstance(value, str):
            value = value.strip()
            if len(value) > 255 or not _EMAIL_RE.match(value):
                raise SettingsError("Enter one valid email address, or leave it empty to use your login email.")
            new.notify_email = value
        else:
            raise SettingsError("Enter one valid email address, or leave it empty to use your login email.")

    if "categories" in payload:
        cats = payload["categories"]
        if not isinstance(cats, dict):
            raise SettingsError("Choose the kinds of alert as on or off.")
        for name, on in cats.items():
            if name not in CATEGORIES:
                continue
            if not isinstance(on, bool):
                raise SettingsError("Choose the kinds of alert as on or off.")
            new.categories[name] = on

    if "timezone" in payload:
        name = payload["timezone"]
        if not isinstance(name, str) or not name or len(name) > 64:
            raise SettingsError("Choose a time zone from the list.")
        try:
            ZoneInfo(name)
        except Exception:
            raise SettingsError("That time zone is not recognised.") from None
        new.timezone = name

    if "work_days" in payload:
        days = payload["work_days"]
        if (
            not isinstance(days, list)
            or not days
            or any(isinstance(d, bool) or not isinstance(d, int) or d < 1 or d > 7 for d in days)
        ):
            raise SettingsError("Choose at least one working day.")
        new.work_days = tuple(sorted(set(days)))

    for key in ("work_start", "work_end"):
        if key in payload:
            value = payload[key]
            if not isinstance(value, str) or not _TIME_RE.match(value):
                raise SettingsError("Enter working hours as HH:MM, for example 09:00.")
            setattr(new, key, value)

    if _minutes(new.work_end) - _minutes(new.work_start) < 60:
        raise SettingsError("Working hours must be at least one hour long and end the same day.")

    if "offline_minutes" in payload:
        minutes = payload["offline_minutes"]
        low, high = OFFLINE_MINUTES_RANGE
        if isinstance(minutes, bool) or not isinstance(minutes, int) or not low <= minutes <= high:
            raise SettingsError(f"Choose between {low} and {high} minutes of silence.")
        new.offline_minutes = minutes

    low, high = RESOURCE_PERCENT_RANGE

    for key, label in (
        ("resource_disk_percent", "disk"),
        ("resource_cpu_percent", "CPU"),
        ("resource_memory_percent", "memory"),
    ):
        if key in payload:
            value = payload[key]
            if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
                raise SettingsError(f"Choose a {label} limit between {low}% and {high}%.")
            setattr(new, key, value)

    if "resource_minutes" in payload:
        value = payload["resource_minutes"]
        low_m, high_m = RESOURCE_MINUTES_RANGE
        if isinstance(value, bool) or not isinstance(value, int) or not low_m <= value <= high_m:
            raise SettingsError(f"Choose between {low_m} and {high_m} minutes for CPU and memory.")
        new.resource_minutes = value

    return new


def save_settings(db: Session, settings: Settings, updated_by_user_id: int | None) -> Settings:
    row = db.get(NotificationSettings, settings.organization_id)
    if row is None:
        row = NotificationSettings(organization_id=settings.organization_id)
        db.add(row)

    row.email_enabled = settings.email_enabled
    row.notify_email = settings.notify_email
    row.cat_files = settings.categories["files"]
    row.cat_firewall = settings.categories["firewall"]
    row.cat_websites = settings.categories["websites"]
    row.cat_offline = settings.categories["offline"]
    row.cat_resources = settings.categories["resources"]
    row.cat_network = settings.categories["network"]
    row.resource_disk_percent = settings.resource_disk_percent
    row.resource_cpu_percent = settings.resource_cpu_percent
    row.resource_memory_percent = settings.resource_memory_percent
    row.resource_minutes = settings.resource_minutes
    row.timezone = settings.timezone
    row.work_days = ",".join(str(d) for d in settings.work_days)
    row.work_start = settings.work_start
    row.work_end = settings.work_end
    row.offline_minutes = settings.offline_minutes
    row.reputation_enabled = settings.reputation_enabled
    row.signin_alerts_enabled = settings.signin_alerts_enabled
    row.updated_by_user_id = updated_by_user_id

    db.commit()
    return get_settings(db, settings.organization_id)


# ---------------------------------------------------------
# Who is the owner
# ---------------------------------------------------------

def _role_rank(role: str | None) -> int:
    value = (role or "").strip().upper()
    if value in ("OWNER", "ORG_OWNER", "ORGANIZATION_OWNER"):
        return 0
    if value in ("ADMIN", "ORG_ADMIN", "ORGANIZATION_ADMIN", "SUPER_ADMIN"):
        return 1
    return 2


def owner_member(db: Session, organization_id: int) -> tuple[int, str] | None:
    """
    The account owner: a member with the OWNER role, else an ADMIN, else the person
    who joined the account first. Only active users count.
    Returns (user_id, login email) or None.
    """

    rows = (
        db.query(OrganizationUser, User)
        .join(User, User.id == OrganizationUser.user_id)
        .filter(OrganizationUser.organization_id == organization_id, User.is_active.is_(True))
        .all()
    )
    if not rows:
        return None

    link, user = min(rows, key=lambda pair: (_role_rank(pair[0].role), pair[0].id))
    return user.id, user.email


def is_owner(db: Session, organization_id: int, user_id: int) -> bool:
    owner = owner_member(db, organization_id)
    return owner is not None and owner[0] == user_id


def resolved_address(db: Session, organization_id: int, settings: Settings | None = None) -> str | None:
    """Where this account's alert emails go: the chosen address, else the owner's login email."""

    settings = settings or get_settings(db, organization_id)
    if settings.notify_email:
        return settings.notify_email

    owner = owner_member(db, organization_id)
    return owner[1] if owner else None


def mask_email(address: str | None) -> str | None:
    if not address or "@" not in address:
        return address
    name, _, domain = address.partition("@")
    return f"{name[:1]}***@{domain}"


# ---------------------------------------------------------
# What is switched on, and working hours
# ---------------------------------------------------------

def rules_enabled(settings: Settings) -> set[str]:
    """Finding rules the owner wants to hear about (nothing when the master switch is off)."""

    if not settings.email_enabled:
        return set()
    return {rule for rule, category in RULE_CATEGORY.items() if settings.categories.get(category)}


def work_window(settings: Settings, local: datetime) -> tuple[datetime, datetime] | None:
    """Today's working window around a local time, or None on a day off."""

    if local.isoweekday() not in settings.work_days:
        return None

    def at(value: str) -> datetime:
        hours, minutes = value.split(":")
        return local.replace(hour=int(hours), minute=int(minutes), second=0, microsecond=0)

    return at(settings.work_start), at(settings.work_end)
