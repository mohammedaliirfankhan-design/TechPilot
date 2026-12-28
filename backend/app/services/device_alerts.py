# device-alerts-version: 3
"""
Alerts that come from a device's state rather than from a file event:

  firewall_off     Windows Firewall is switched off (fully or for some network types)
  dangerous_site   a device connected to a site on the malware/phishing lists
  device_offline   a PC that was working today went quiet during working hours
  device_online    ... and is reporting again
  high_disk        the disk is nearly full
  high_cpu         the CPU has stayed busy for several minutes
  high_memory      memory use has stayed high for several minutes
  new_port         a PC started listening on a TCP port it has not had open in two weeks

They are created as findings (same table and screens as the file findings)
and emailed by the notifier, but ONLY for an account whose owner switched
that kind of alert on. Nothing is created for an account that has not.

Each situation produces one finding per device per day (a still-open problem
reminds once a day). A finding is created once and never touched again, so
the notifier's "wait until things settle" rule is not restarted by this loop.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from app.services.file_findings import Candidate, _aware, _store
from app.services.notification_settings import Settings, get_settings, rules_enabled, work_window

logger = logging.getLogger(__name__)

INTERVAL_SECONDS = int(os.getenv("DEVICE_ALERTS_INTERVAL_SECONDS", "120"))

# A firewall reading older than this is a sleeping or offline PC, not a live problem.
FIREWALL_MAX_AGE = timedelta(minutes=10)

# A site counts as "visited just now" if it was seen this recently.
SITE_RECENT = timedelta(minutes=30)

# A PC that is reporting again within this long counts as back online.
ONLINE_GRACE = timedelta(minutes=5)

# After the server (re)starts, devices have not had time to report yet.
# Judging them "quiet" too early would blame every PC for the server's own sleep.
OFFLINE_UPTIME_GUARD_SECONDS = 15 * 60

_process_started = time.monotonic()
_started = False
_lock = threading.Lock()
_state: dict[str, Any] = {"last_run_at": None, "last_created": 0, "last_error": None}

_PROFILE_WORDS = {
    "public_enabled": "public networks (cafés, airports, hotspots)",
    "private_enabled": "home and trusted networks",
    "domain_enabled": "the company network",
}


def _join(items: list[str]) -> str:
    if len(items) <= 1:
        return "".join(items)
    return f"{', '.join(items[:-1])} and {items[-1]}"


def _duration(delta: timedelta) -> str:
    minutes = max(int(delta.total_seconds() // 60), 0)
    hours, rest = divmod(minutes, 60)
    if hours and rest:
        return f"{hours} h {rest} min"
    if hours:
        return f"{hours} h"
    return f"{rest} min"


def _create_once(db: Any, organization_id: int, device_id: str, candidate: Candidate) -> bool:
    """Create the finding unless it already exists. An existing one is left exactly as it is."""

    from app.models.file_finding import FileFinding

    exists = (
        db.query(FileFinding.id)
        .filter(FileFinding.device_id == device_id, FileFinding.fingerprint == candidate.fingerprint)
        .first()
    )
    if exists is not None:
        return False

    return _store(db, organization_id, device_id, candidate)


def _enrolled_agents(db: Any, organization_id: int) -> list[Any]:
    from app.models.agent import Agent

    return (
        db.query(Agent)
        .filter(Agent.organization_id == organization_id, Agent.agent_token_hash.isnot(None))
        .all()
    )


# ---------------------------------------------------------------- firewall

def _firewall_alerts(db: Any, organization_id: int, settings: Settings, now: datetime) -> int:
    from app.models.firewall_posture import FirewallPosture
    from app.models.network_snapshot import NetworkSnapshot

    zone = settings.zone()
    day = now.astimezone(zone).date().isoformat()
    created = 0

    for agent in _enrolled_agents(db, organization_id):
        row = (
            db.query(NetworkSnapshot, FirewallPosture)
            .join(FirewallPosture, FirewallPosture.snapshot_id == NetworkSnapshot.id)
            .filter(
                NetworkSnapshot.device_id == agent.device_id,
                NetworkSnapshot.organization_id == organization_id,
            )
            .order_by(NetworkSnapshot.collected_at.desc(), NetworkSnapshot.id.desc())
            .first()
        )
        if row is None:
            continue

        snapshot, posture = row

        if not posture.available or now - _aware(snapshot.collected_at) > FIREWALL_MAX_AGE:
            continue

        off = [key for key in ("public_enabled", "private_enabled", "domain_enabled") if getattr(posture, key) is False]
        if not off:
            continue

        title = "Firewall is off on public networks" if "public_enabled" in off else "Firewall is partly off"
        detail = f"Windows Firewall is switched off for {_join([_PROFILE_WORDS[k] for k in off])}. Turn it back on."

        created += _create_once(
            db,
            organization_id,
            agent.device_id,
            Candidate(
                rule="firewall_off",
                title=title,
                detail=detail,
                subject=None,
                fingerprint=f"fwoff|{agent.device_id}|{'+'.join(sorted(off))}|{day}",
                occurred_at=now,
                severity="risk" if "public_enabled" in off else "warn",
            ),
        )

    return created


# ---------------------------------------------------------------- websites

def _website_alerts(db: Any, organization_id: int, settings: Settings, now: datetime) -> int:
    from app.models.network_domain import NetworkDomain

    zone = settings.zone()
    created = 0

    rows = (
        db.query(NetworkDomain)
        .filter(
            NetworkDomain.organization_id == organization_id,
            NetworkDomain.risk == "risky",
            NetworkDomain.last_seen >= now - SITE_RECENT,
        )
        .all()
    )

    for row in rows:
        seen = _aware(row.last_seen)
        apps = ", ".join(str(a) for a in (row.apps or [])[:3])
        reason = row.reason or "Listed as dangerous"
        detail = f"{reason}." + (f" Opened by {apps}." if apps else "") + " Check this device for malware."

        created += _create_once(
            db,
            organization_id,
            row.device_id,
            Candidate(
                rule="dangerous_site",
                title=f"Dangerous website visited: {row.domain}"[:200],
                detail=detail[:1000],
                subject=row.domain[:300],
                fingerprint=f"site|{row.device_id}|{row.domain}|{seen.astimezone(zone).date().isoformat()}"[:200],
                occurred_at=seen,
                severity="risk",
            ),
        )

    return created


# ---------------------------------------------------------------- offline / online

def _offline_alerts(db: Any, organization_id: int, settings: Settings, now: datetime) -> int:
    from app.models.file_finding import FileFinding

    if time.monotonic() - _process_started < OFFLINE_UPTIME_GUARD_SECONDS:
        return 0

    zone = settings.zone()
    local = now.astimezone(zone)
    window = work_window(settings, local)
    if window is None:
        return 0

    start, end = window
    in_hours = start <= local <= end
    day = local.date().isoformat()
    quiet = timedelta(minutes=settings.offline_minutes)
    created = 0

    for agent in _enrolled_agents(db, organization_id):
        if agent.last_seen is None:
            continue

        last_seen = _aware(agent.last_seen)
        silent = now - last_seen
        name = agent.display_name or agent.hostname

        offline_fp = f"offline|{agent.device_id}|{day}"

        # Gone quiet: it was working today (so a PC that simply was not switched
        # on yet is not blamed), the silence is long enough, and it is working hours.
        if in_hours and last_seen.astimezone(zone) >= start and silent >= quiet:
            created += _create_once(
                db,
                organization_id,
                agent.device_id,
                Candidate(
                    rule="device_offline",
                    title=f"{name} has gone quiet",
                    detail=(
                        f"No report for {_duration(silent)} during working hours. "
                        f"Last heard from at {last_seen.astimezone(zone).strftime('%H:%M')}. "
                        "It may be switched off, asleep or offline."
                    ),
                    subject=None,
                    fingerprint=offline_fp,
                    occurred_at=now,
                ),
            )
            continue

        # Back again: it went quiet today and is reporting once more.
        if silent <= ONLINE_GRACE:
            went_quiet = (
                db.query(FileFinding.id)
                .filter(FileFinding.device_id == agent.device_id, FileFinding.fingerprint == offline_fp)
                .first()
            )
            if went_quiet is not None:
                created += _create_once(
                    db,
                    organization_id,
                    agent.device_id,
                    Candidate(
                        rule="device_online",
                        title=f"{name} is back online",
                        detail="It is reporting again.",
                        subject=None,
                        fingerprint=f"online|{agent.device_id}|{day}",
                        occurred_at=now,
                        severity="info",
                    ),
                )

    return created


# ---------------------------------------------------------------- resources

# A PC counts as reporting if its newest reading is this recent.
RESOURCE_FRESH = timedelta(minutes=10)

# At least this many readings must fall inside the window, so one odd reading is never enough.
RESOURCE_MIN_READINGS = 3


def _resource_alerts(db: Any, organization_id: int, settings: Settings, now: datetime, wanted: set[str]) -> int:
    from sqlalchemy import func

    from app.models.telemetry import Telemetry

    zone = settings.zone()
    day = now.astimezone(zone).date().isoformat()
    window = timedelta(minutes=settings.resource_minutes)
    created = 0

    for agent in _enrolled_agents(db, organization_id):
        name = agent.display_name or agent.hostname

        newest = (
            db.query(Telemetry)
            .filter(Telemetry.device_id == agent.device_id)
            .order_by(Telemetry.collected_at.desc(), Telemetry.id.desc())
            .first()
        )
        if newest is None or now - _aware(newest.collected_at) > RESOURCE_FRESH:
            continue  # asleep or offline: old readings are not a live problem

        if "high_disk" in wanted and newest.disk_percent >= settings.resource_disk_percent:
            percent = newest.disk_percent
            created += _create_once(
                db,
                organization_id,
                agent.device_id,
                Candidate(
                    rule="high_disk",
                    title=f"{name}: disk is {percent:.0f}% full",
                    detail=(
                        f"The disk is {percent:.0f}% full (your limit is {settings.resource_disk_percent}%). "
                        "Free up space before it fills completely."
                    ),
                    subject=None,
                    fingerprint=f"res|disk|{agent.device_id}|{day}",
                    occurred_at=now,
                    severity="risk" if percent >= 95 else "warn",
                ),
            )

        for rule, column, label, limit in (
            ("high_cpu", Telemetry.cpu_percent, "CPU", settings.resource_cpu_percent),
            ("high_memory", Telemetry.memory_percent, "Memory", settings.resource_memory_percent),
        ):
            if rule not in wanted:
                continue

            count, first, lowest, average = (
                db.query(
                    func.count(Telemetry.id),
                    func.min(Telemetry.collected_at),
                    func.min(column),
                    func.avg(column),
                )
                .filter(Telemetry.device_id == agent.device_id, Telemetry.collected_at >= now - window)
                .one()
            )

            if count < RESOURCE_MIN_READINGS or first is None or lowest is None:
                continue

            # The readings must cover (nearly) the whole window, and every one must be over the limit.
            if now - _aware(first) < window * 0.7 or lowest < limit:
                continue

            created += _create_once(
                db,
                organization_id,
                agent.device_id,
                Candidate(
                    rule=rule,
                    title=f"{name}: {label.lower()} is high",
                    detail=(
                        f"{label} has stayed at {lowest:.0f}% or more for the last {settings.resource_minutes} minutes "
                        f"(average {average:.0f}%, your limit is {limit}%). Check what is using it."
                    ),
                    subject=None,
                    fingerprint=f"res|{rule}|{agent.device_id}|{day}",
                    occurred_at=now,
                ),
            )

    return created


# ---------------------------------------------------------------- new open ports

# A network snapshot older than this is a sleeping or offline PC, not a live problem.
PORT_FRESH = timedelta(minutes=10)

# A port counts as "new" only if this PC has not had it open in the last two weeks.
PORT_BASELINE = timedelta(days=14)

# ... and only once we have watched the PC long enough to know what is normal for it.
PORT_MIN_BASELINE_SNAPSHOTS = 3
PORT_MIN_BASELINE_SPAN = timedelta(hours=1)

# Ports from here up are picked at random by programs for short-lived use.
PORT_EPHEMERAL_FROM = 49152

# A software install can open many ports at once: report a few, not a flood.
PORT_MAX_PER_PASS = 5

PORT_RISKY = {
    21: "FTP",
    23: "Telnet",
    445: "Windows file sharing (SMB)",
    3389: "Remote Desktop",
    5900: "VNC remote control",
}


def _exposed_ports(db: Any, snapshot_id: int) -> dict[tuple[str, int, str], str]:
    """TCP ports a snapshot shows open to the network (not localhost), as {(protocol, port, program): address}."""

    from app.models.network_listener import NetworkListener

    found: dict[tuple[str, int, str], str] = {}

    rows = (
        db.query(NetworkListener.protocol, NetworkListener.bind_address, NetworkListener.port, NetworkListener.process_name)
        .filter(NetworkListener.snapshot_id == snapshot_id)
        .all()
    )

    for protocol, bind_address, port, process_name in rows:
        if str(protocol or "").upper() != "TCP":
            continue

        if not port or port <= 0 or port >= PORT_EPHEMERAL_FROM:
            continue

        if str(bind_address or "").strip().lower() in ("127.0.0.1", "::1", "localhost"):
            continue

        found[("TCP", int(port), str(process_name or "").strip().lower())] = str(bind_address or "")

    return found


def _port_alerts(db: Any, organization_id: int, settings: Settings, now: datetime) -> int:
    from sqlalchemy import func

    from app.models.network_listener import NetworkListener
    from app.models.network_snapshot import NetworkSnapshot

    created = 0

    for agent in _enrolled_agents(db, organization_id):
        name = agent.display_name or agent.hostname

        snapshots = (
            db.query(NetworkSnapshot)
            .filter(NetworkSnapshot.device_id == agent.device_id, NetworkSnapshot.organization_id == organization_id)
            .order_by(NetworkSnapshot.collected_at.desc(), NetworkSnapshot.id.desc())
            .limit(2)
            .all()
        )
        if len(snapshots) < 2:
            continue

        latest, previous = snapshots

        if now - _aware(latest.collected_at) > PORT_FRESH:
            continue

        current = _exposed_ports(db, latest.id)
        newly = [key for key in current if key not in _exposed_ports(db, previous.id)]
        if not newly:
            continue

        # Cheap checks passed: now compare with everything this PC has had open lately.
        window_start = latest.collected_at - PORT_BASELINE
        count, earliest = (
            db.query(func.count(NetworkSnapshot.id), func.min(NetworkSnapshot.collected_at))
            .filter(
                NetworkSnapshot.device_id == agent.device_id,
                NetworkSnapshot.collected_at < latest.collected_at,
                NetworkSnapshot.collected_at >= window_start,
            )
            .one()
        )
        if count < PORT_MIN_BASELINE_SNAPSHOTS or earliest is None:
            continue
        if _aware(latest.collected_at) - _aware(earliest) < PORT_MIN_BASELINE_SPAN:
            continue

        seen_rows = (
            db.query(NetworkListener.protocol, NetworkListener.port, NetworkListener.process_name)
            .join(NetworkSnapshot, NetworkSnapshot.id == NetworkListener.snapshot_id)
            .filter(
                NetworkSnapshot.device_id == agent.device_id,
                NetworkSnapshot.collected_at < latest.collected_at,
                NetworkSnapshot.collected_at >= window_start,
                NetworkListener.port.in_({key[1] for key in newly}),
            )
            .distinct()
            .all()
        )
        seen = {(str(p or "").upper(), int(port), str(proc or "").strip().lower()) for p, port, proc in seen_rows}

        made = 0

        for key in sorted(newly, key=lambda k: k[1]):
            if key in seen or made >= PORT_MAX_PER_PASS:
                continue

            _protocol, port, program = key
            address = current[key]
            who = f"opened by {program}" if program else "opened by a program we could not name"
            exposure = "the whole network" if address in ("0.0.0.0", "::", "") else address
            risky = PORT_RISKY.get(port)

            made += _create_once(
                db,
                organization_id,
                agent.device_id,
                Candidate(
                    rule="new_port",
                    title=f"{name}: new open port {port}"[:200],
                    detail=(
                        f"TCP port {port}{f' ({risky})' if risky else ''} is now open to {exposure}, {who}. "
                        f"It was not open on this PC in the last {PORT_BASELINE.days} days. "
                        "If you do not recognise it, check the PC."
                    )[:1000],
                    subject=None,
                    fingerprint=f"port|{agent.device_id}|{port}|{program}"[:200],
                    occurred_at=now,
                    severity="risk" if risky else "warn",
                ),
            )

        created += made

    return created


# ---------------------------------------------------------------- driver

def evaluate_org(db: Any, organization_id: int, now: datetime | None = None) -> int:
    """Run the rules this account's owner switched on. Returns how many findings were created."""

    now = now or datetime.now(timezone.utc)
    settings = get_settings(db, organization_id)
    wanted = rules_enabled(settings)

    created = 0

    if "firewall_off" in wanted:
        created += _firewall_alerts(db, organization_id, settings, now)

    if "dangerous_site" in wanted:
        created += _website_alerts(db, organization_id, settings, now)

    if "device_offline" in wanted:
        created += _offline_alerts(db, organization_id, settings, now)

    if wanted & {"high_disk", "high_cpu", "high_memory"}:
        created += _resource_alerts(db, organization_id, settings, now, wanted)

    if "new_port" in wanted:
        created += _port_alerts(db, organization_id, settings, now)

    db.commit()
    return created


def evaluate_all(session_factory: Callable[[], Any], now: datetime | None = None) -> int:
    """One pass over every account that has email alerts switched on. Never raises."""

    from app.models.notification_settings import NotificationSettings

    total = 0

    with session_factory() as db:
        try:
            org_ids = [
                row[0]
                for row in db.query(NotificationSettings.organization_id)
                .filter(NotificationSettings.email_enabled.is_(True))
                .all()
            ]
        except Exception as exc:
            logger.warning("Device alerts: could not list accounts: %s", exc)
            return 0

        for organization_id in org_ids:
            try:
                total += evaluate_org(db, organization_id, now)
            except Exception as exc:
                db.rollback()
                logger.warning("Device alerts failed for organization %s: %s", organization_id, exc)

    return total


def _loop(session_factory: Callable[[], Any]) -> None:
    while True:
        try:
            created = evaluate_all(session_factory)
            _state.update(last_run_at=datetime.now(timezone.utc).isoformat(), last_created=created, last_error=None)
        except Exception as exc:  # the loop must survive anything
            _state["last_error"] = type(exc).__name__
            logger.warning("Device alerts pass failed: %s", exc)
        time.sleep(INTERVAL_SECONDS)


def start_device_alerts(session_factory: Callable[[], Any] | None = None) -> None:
    """Start the background checks once per process. Never stops the API from starting."""

    global _started

    with _lock:
        if _started:
            return

    if session_factory is None:
        try:
            from app.database import SessionLocal
        except Exception as exc:  # noqa: BLE001
            logger.warning("Device alerts not started: %s", exc)
            return

        session_factory = SessionLocal

    with _lock:
        if _started:
            return
        _started = True

    threading.Thread(target=_loop, args=(session_factory,), daemon=True, name="device-alerts").start()


def alerts_status() -> dict:
    return dict(_state)
