# sign-in-log-version: 1
"""
The record of console sign-ins, and the "new device" email.

A sign-in is "new" when the same browser type (for example Chrome on Windows)
has not signed in successfully from the same IP address in the last 30 days.
The very first recorded sign-in of an account is never reported, so switching
this on does not email everyone at once.

The email goes to the address the account owner chose on the Notifications
page, and only if the owner switched on "Email alerts" and "Sign-in alerts".
"""

from __future__ import annotations

import html
import logging
import os
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.models.sign_in_event import SignInEvent
from app.models.user import User
from app.services import login_guard

logger = logging.getLogger("TechAIPILOT.sign_in_log")

NEW_DEVICE_DAYS = 30
KEEP_DAYS = 90

_CONTROL = re.compile(r"[\x00-\x1f\x7f]+")


def _clean(value: str | None, limit: int) -> str | None:
    if not value:
        return None

    return _CONTROL.sub(" ", value).strip()[:limit] or None


def describe_browser(user_agent: str | None) -> str:
    """'Chrome on Windows' from a browser's user-agent text. No version numbers."""
    low = (user_agent or "").lower()

    if not low:
        return "Unknown browser"

    if "edg/" in low or "edga/" in low or "edgios/" in low:
        browser = "Edge"
    elif "opr/" in low or "opera" in low:
        browser = "Opera"
    elif "firefox/" in low or "fxios/" in low:
        browser = "Firefox"
    elif "samsungbrowser" in low:
        browser = "Samsung Internet"
    elif "chrome/" in low or "crios/" in low:
        browser = "Chrome"
    elif "safari/" in low:
        browser = "Safari"
    else:
        browser = "Other browser"

    if "windows" in low:
        system = "Windows"
    elif "android" in low:
        system = "Android"
    elif "iphone" in low or "ipad" in low:
        system = "iOS"
    elif "mac os x" in low or "macintosh" in low:
        system = "macOS"
    elif "cros" in low:
        system = "ChromeOS"
    elif "linux" in low:
        system = "Linux"
    else:
        system = ""

    return f"{browser} on {system}" if system else browser


def _details(request) -> tuple[str, str, str | None]:
    agent = _clean(request.headers.get("user-agent"), 300)
    return login_guard.client_ip(request)[:64], describe_browser(agent), agent


def _is_new_device(db: Session, user_id: int, ip: str, browser: str, now: datetime) -> bool:
    ever = (
        db.query(SignInEvent.id)
        .filter(SignInEvent.user_id == user_id, SignInEvent.outcome == "SUCCESS")
        .first()
    )

    if ever is None:
        return False

    seen = (
        db.query(SignInEvent.id)
        .filter(
            SignInEvent.user_id == user_id,
            SignInEvent.outcome == "SUCCESS",
            SignInEvent.occurred_at >= now - timedelta(days=NEW_DEVICE_DAYS),
            SignInEvent.ip == ip,
            SignInEvent.browser == browser,
        )
        .first()
    )

    return seen is None


def record_failure(db: Session, user: User, request, outcome: str) -> None:
    """Remember a wrong password or a wrong code. Never raises."""
    try:
        ip, browser, agent = _details(request)

        db.add(
            SignInEvent(
                user_id=user.id,
                occurred_at=datetime.now(timezone.utc),
                outcome=outcome,
                ip=ip,
                browser=browser,
                user_agent=agent,
            )
        )
        db.commit()

    except Exception as error:  # noqa: BLE001 - signing in must not depend on the log
        db.rollback()
        logger.warning("Could not record a sign-in: %s", type(error).__name__)


def record_success(db: Session, user: User, request) -> SignInEvent | None:
    """Remember a successful sign-in and whether it came from somewhere new. Never raises."""
    try:
        now = datetime.now(timezone.utc)
        ip, browser, agent = _details(request)
        new_device = _is_new_device(db, user.id, ip, browser, now)

        event = SignInEvent(
            user_id=user.id,
            occurred_at=now,
            outcome="SUCCESS",
            ip=ip,
            browser=browser,
            user_agent=agent,
            new_device=new_device,
        )
        db.add(event)

        db.query(SignInEvent).filter(
            SignInEvent.user_id == user.id,
            SignInEvent.occurred_at < now - timedelta(days=KEEP_DAYS),
        ).delete(synchronize_session=False)

        db.commit()
        db.refresh(event)
        return event

    except Exception as error:  # noqa: BLE001
        db.rollback()
        logger.warning("Could not record a sign-in: %s", type(error).__name__)
        return None


def prepare_new_device_alert(db: Session, user: User, event: SignInEvent):
    """
    (subject, text, html, recipients) for the email, or None when nothing should be sent.
    Reads everything it needs now, so the sending itself does not touch the database.
    """
    try:
        from app.services import email_notify
        from app.services.notification_settings import get_settings, resolved_address
        from app.services.organization import get_user_default_organization

        if not event.new_device or email_notify.provider() is None:
            return None

        organization = get_user_default_organization(db, user)

        if organization is None:
            return None

        settings = get_settings(db, organization.id)

        if not (settings.email_enabled and settings.signin_alerts_enabled):
            return None

        address = resolved_address(db, organization.id, settings)

        if not address:
            return None

        when = event.occurred_at

        if when.tzinfo is None:
            when = when.replace(tzinfo=timezone.utc)

        local = when.astimezone(settings.zone()).strftime("%d %b %Y, %H:%M")
        subject, text, body = build_alert(
            account=user.email,
            when=f"{local} ({settings.timezone})",
            browser=event.browser or "Unknown browser",
            ip=event.ip or "unknown",
            console_url=os.getenv("CONSOLE_URL", "").strip() or None,
        )

        return subject, text, body, [address]

    except Exception as error:  # noqa: BLE001
        logger.warning("Sign-in alert not prepared: %s", type(error).__name__)
        return None


def build_alert(account: str, when: str, browser: str, ip: str, console_url: str | None):
    account = _clean(account, 255) or "your account"
    browser = _clean(browser, 80) or "Unknown browser"
    ip = _clean(ip, 64) or "unknown"
    when = _clean(when, 80) or ""

    subject = "[TechAIPILOT] New sign-in to your console"

    advice = (
        "If this was you, you do not need to do anything. If it was not, change the "
        "password of this account and turn on two-step sign-in on the Account security page."
    )
    footer = (
        "You get this because Sign-in alerts are switched on on the Notifications page. "
        "This mailbox is not monitored."
    )

    lines = [
        "Someone signed in to the TechAIPILOT console from a browser or place not used recently.",
        "",
        f"Account:  {account}",
        f"When:     {when}",
        f"Browser:  {browser}",
        f"IP:       {ip}",
        "",
        advice,
    ]

    link = ""

    if console_url:
        lines += ["", f"Open the console: {console_url}"]
        link = f'<p><a href="{html.escape(console_url, quote=True)}">Open the console</a></p>'

    lines += ["", footer]

    rows = "".join(
        f'<tr><td style="padding:3px 14px 3px 0;color:#666">{label}</td><td><strong>{html.escape(value)}</strong></td></tr>'
        for label, value in (("Account", account), ("When", when), ("Browser", browser), ("IP address", ip))
    )

    body = (
        '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222">'
        "<p>Someone signed in to the TechAIPILOT console from a browser or place not used recently.</p>"
        f'<table style="border-collapse:collapse;margin:8px 0 14px">{rows}</table>'
        f"<p>{html.escape(advice)}</p>{link}"
        f'<p style="color:#888;font-size:12px">{html.escape(footer)}</p></div>'
    )

    return subject, "\n".join(lines), body


def send_alert(subject: str, text: str, body: str, to: list[str]) -> None:
    """Runs after the sign-in response is sent. A failure is logged, never raised."""
    try:
        from app.services import email_notify

        email_notify.send_email(subject, text, body, to)

    except Exception as error:  # noqa: BLE001
        logger.warning("Sign-in alert email failed: %s", type(error).__name__)