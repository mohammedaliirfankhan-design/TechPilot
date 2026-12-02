# file-reputation-version: 1
"""
Checks the fingerprint (SHA-256) of downloaded files against MalwareBazaar,
the free public list of known malware run by abuse.ch.

What is sent: the 64-character fingerprint of a file, nothing else. No file
name, no file contents, no device, no account. What comes back is only "known
as <name>" or "not on the list".

Rules of the design
-------------------
  - Opt-in: runs only for accounts whose owner switched it on
    (Notifications page), and only if the server has a key.
  - "Not on the list" is NOT "safe": the list only knows malware somebody has
    already reported. Nothing is ever shown as "verified safe".
  - A known file creates a "known_malware" finding (serious), which can be
    emailed like the other findings and dismissed.
  - Answers are cached (one answer serves every account), requests are
    paced, and a failure never stops anything else.

Server settings
---------------
  MALWAREBAZAAR_AUTH_KEY        free key from https://auth.abuse.ch (required)
  MALWAREBAZAAR_URL             override the address (tests only)
  REPUTATION_INTERVAL_SECONDS   time between passes (default 300)
  REPUTATION_MAX_PER_PASS       fingerprints asked per pass (default 30)
  REPUTATION_MAX_PER_DAY        fingerprints asked per day (default 1500)
  REPUTATION_PAUSE_SECONDS      pause between requests (default 1.5)

abuse.ch asks commercial users to check whether their terms require a paid
plan; see https://bazaar.abuse.ch/api/ .
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

logger = logging.getLogger("TechAIPILOT.file_reputation")

DEFAULT_URL = "https://mb-api.abuse.ch/api/v1/"
HTTP_TIMEOUT_SECONDS = 20
FIRST_RUN_DELAY_SECONDS = 90
TEST_MIN_GAP_SECONDS = 5

# Only files that arrived recently are looked at.
EVENT_WINDOW_DAYS = 7

# An unknown file is asked about again after these many hours (new malware is
# added to the list every day); after the last one it is left alone.
RECHECK_AFTER_HOURS = (6, 24, 72)

CHECKED_EVENT_TYPES = ("browser_download", "file_downloaded", "usb_file_written")

# The standard harmless EICAR antivirus test file. Used only to prove that the
# key and the connection work; it says nothing about any real file.
EICAR_SHA256 = "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f"
EMPTY_FILE_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")

_lock = threading.Lock()
_stop = threading.Event()
_thread: threading.Thread | None = None
_state: dict[str, Any] = {
    "running": False,
    "last_run_at": None,
    "last_error": None,
    "day": None,
    "asked_today": 0,
    "last_test_at": None,
}


class ReputationError(Exception):
    """The list could not be asked. The message is safe to show to the owner."""


class StopPass(ReputationError):
    """Something that will fail again at once (bad key, rate limit, no network)."""


class TooSoon(ReputationError):
    pass


@dataclass
class Result:
    verdict: str  # "malicious" | "not_listed"
    signature: str | None = None
    file_type: str | None = None
    tags: str | None = None


# ---------------------------------------------------------------- helpers

def _env(name: str) -> str:
    return (os.getenv(name) or "").strip()


def _int_env(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        value = int(_env(name)) if _env(name) else default
    except ValueError:
        value = default

    return max(minimum, min(maximum, value))


def _float_env(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        value = float(_env(name)) if _env(name) else default
    except ValueError:
        value = default

    return max(minimum, min(maximum, value))


def configured() -> bool:
    return bool(_env("MALWAREBAZAAR_AUTH_KEY"))


def _clip(value: Any, limit: int) -> str | None:
    if value is None:
        return None

    text = _CONTROL.sub(" ", str(value))
    text = " ".join(text.split())
    return text[:limit] or None


def valid_hash(value: Any) -> bool:
    return isinstance(value, str) and bool(_SHA256.match(value))


def _aware(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _http(url: str, body: bytes, headers: dict[str, str]) -> tuple[int, bytes]:
    request = urllib.request.Request(url, data=body, headers=headers, method="POST")

    try:
        with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT_SECONDS) as response:
            return response.status, response.read(2_000_000)

    except urllib.error.HTTPError as error:
        return error.code, error.read(20_000)

    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise StopPass(f"Could not reach MalwareBazaar ({type(error).__name__}).") from None


# ----------------------------------------------------------------- lookup

def lookup_hash(sha256: str) -> Result:
    """Ask MalwareBazaar about one fingerprint."""
    key = _env("MALWAREBAZAAR_AUTH_KEY")

    if not key:
        raise StopPass("The MalwareBazaar key is not set on the server.")

    if not valid_hash(sha256):
        raise ReputationError("Not a SHA-256 fingerprint.")

    status, raw = _http(
        _env("MALWAREBAZAAR_URL") or DEFAULT_URL,
        urllib.parse.urlencode({"query": "get_info", "hash": sha256}).encode("ascii"),
        {
            "Auth-Key": key,
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept": "application/json",
            "User-Agent": "TechAIPILOT-reputation/1.0",
        },
    )

    if status in (401, 403):
        raise StopPass("MalwareBazaar refused the key. Check MALWAREBAZAAR_AUTH_KEY.")

    if status == 429:
        raise StopPass("MalwareBazaar asked us to slow down (too many requests).")

    if status != 200:
        raise StopPass(f"MalwareBazaar answered with an error ({status}).")

    try:
        payload = json.loads(raw.decode("utf-8", "replace"))
    except ValueError:
        raise StopPass("MalwareBazaar sent an answer that could not be read.") from None

    answer = payload.get("query_status") if isinstance(payload, dict) else None

    if answer == "ok":
        rows = payload.get("data")
        row = rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], dict) else None

        if row is None:
            raise ReputationError("MalwareBazaar listed the file but sent no details.")

        tags = row.get("tags")
        tag_text = ", ".join(str(t) for t in tags[:8]) if isinstance(tags, list) else None

        return Result(
            verdict="malicious",
            signature=_clip(row.get("signature"), 120),
            file_type=_clip(row.get("file_type"), 40),
            tags=_clip(tag_text, 300),
        )

    if answer in ("hash_not_found", "no_results"):
        return Result(verdict="not_listed")

    # Anything else (a refused key, a blocked account, a format change) is a
    # problem to show, never an "all clear".
    raise StopPass(f"MalwareBazaar answered '{_clip(answer, 40) or 'nothing'}'. Check the key and the account on auth.abuse.ch.")


# --------------------------------------------------------------- the pass

def _next_check(checks: int, now: datetime) -> datetime | None:
    if checks - 1 < len(RECHECK_AFTER_HOURS):
        return now + timedelta(hours=RECHECK_AFTER_HOURS[checks - 1])

    return None


def _record(**values: Any) -> None:
    with _lock:
        _state.update(values)


def _day_budget(now: datetime) -> int:
    today = now.date().isoformat()

    with _lock:
        if _state["day"] != today:
            _state["day"] = today
            _state["asked_today"] = 0

        return max(0, _int_env("REPUTATION_MAX_PER_DAY", 1500, 1, 100_000) - _state["asked_today"])


def _store_answer(db: Any, sha256: str, result: Result, now: datetime) -> None:
    from sqlalchemy.exc import IntegrityError

    from app.models.file_reputation import FileReputation

    row = db.get(FileReputation, sha256)

    if row is None:
        try:
            with db.begin_nested():
                db.add(
                    FileReputation(
                        sha256=sha256,
                        verdict=result.verdict,
                        signature=result.signature,
                        file_type=result.file_type,
                        tags=result.tags,
                        first_checked_at=now,
                        last_checked_at=now,
                        next_check_at=None if result.verdict == "malicious" else _next_check(1, now),
                        checks=1,
                    )
                )
            return

        except IntegrityError:
            # Another process stored the same answer a moment ago.
            row = db.get(FileReputation, sha256)

            if row is None:
                return

    row.checks = (row.checks or 0) + 1
    row.last_checked_at = now
    row.verdict = result.verdict
    row.signature = result.signature
    row.file_type = result.file_type
    row.tags = result.tags
    row.next_check_at = None if result.verdict == "malicious" else _next_check(row.checks, now)


def _raise_findings(db: Any, organization_ids: list[int], window_start: datetime) -> int:
    """A finding for every recent file, in the opted-in accounts, that is known malware."""
    from app.models.file_event import FileEvent
    from app.models.file_reputation import FileReputation
    from app.services.file_findings import Candidate, _clip as clip_text, _store

    known = {
        row.sha256: row
        for row in db.query(FileReputation).filter(FileReputation.verdict == "malicious").all()
    }

    if not known:
        return 0

    events = (
        db.query(FileEvent)
        .filter(
            FileEvent.organization_id.in_(organization_ids),
            FileEvent.event_type.in_(CHECKED_EVENT_TYPES),
            FileEvent.sha256.in_(list(known)),
            FileEvent.received_at >= window_start,
        )
        .order_by(FileEvent.id)
        .all()
    )

    count = 0

    for event in events:
        answer = known[event.sha256]
        name = event.file_name or "a file"
        what = answer.signature or "known malware"

        if answer.file_type:
            what += f" ({answer.file_type})"

        where = (
            f"From {event.source_domain}"
            if event.source_domain
            else f"Copied to {event.drive_letter or 'a USB drive'}"
            if event.event_type == "usb_file_written"
            else "Source unknown"
        )

        candidate = Candidate(
            rule="known_malware",
            severity="risk",
            title=clip_text(f"Known malware: {name}", 200) or "Known malware",
            detail=clip_text(f"Listed on MalwareBazaar as {what} · {where}. Do not open it.", 1000),
            subject=clip_text(name, 300),
            fingerprint=f"malware|{event.sha256}",
            occurred_at=_aware(event.occurred_at),
        )

        _store(db, event.organization_id, event.device_id, candidate)
        count += 1

    db.commit()
    return count


def check_pending(
    session_factory: Callable[[], Any],
    now: datetime | None = None,
    lookup: Callable[[str], Result] | None = None,
    pause: Callable[[float], Any] | None = None,
) -> dict[str, int]:
    """One pass. Asks about new fingerprints, then raises findings. Never raises."""
    from app.models.file_event import FileEvent
    from app.models.file_reputation import FileReputation
    from app.models.notification_settings import NotificationSettings

    summary = {"asked": 0, "malicious": 0, "findings": 0}

    if not configured():
        return summary

    now = now or datetime.now(timezone.utc)
    lookup = lookup or lookup_hash
    pause = pause or time.sleep
    gap = _float_env("REPUTATION_PAUSE_SECONDS", 1.5, 0.0, 60.0)
    per_pass = _int_env("REPUTATION_MAX_PER_PASS", 30, 1, 500)
    window_start = now - timedelta(days=EVENT_WINDOW_DAYS)

    try:
        with session_factory() as db:
            organization_ids = [
                row[0]
                for row in db.query(NotificationSettings.organization_id)
                .filter(NotificationSettings.reputation_enabled.is_(True))
                .all()
            ]

            if not organization_ids:
                _record(last_run_at=now, last_error=None)
                return summary

            seen = [
                row[0]
                for row in db.query(FileEvent.sha256)
                .filter(
                    FileEvent.organization_id.in_(organization_ids),
                    FileEvent.event_type.in_(CHECKED_EVENT_TYPES),
                    FileEvent.sha256.isnot(None),
                    FileEvent.received_at >= window_start,
                )
                .distinct()
                .limit(2000)
                .all()
            ]

            hashes = [h.lower() for h in seen if valid_hash((h or "").lower()) and h.lower() != EMPTY_FILE_SHA256]
            hashes = list(dict.fromkeys(hashes))

            cached: dict[str, Any] = {}

            for start in range(0, len(hashes), 500):
                chunk = hashes[start:start + 500]
                for row in db.query(FileReputation).filter(FileReputation.sha256.in_(chunk)).all():
                    cached[row.sha256] = row

            due = [
                h for h in hashes
                if h not in cached
                or (cached[h].next_check_at is not None and _aware(cached[h].next_check_at) <= now)
            ]

            budget = min(per_pass, _day_budget(now))
            error: str | None = None

            for sha256 in due[:budget]:
                try:
                    result = lookup(sha256)

                except StopPass as stop:
                    error = str(stop)
                    break

                except ReputationError as problem:
                    error = str(problem)
                    continue

                _store_answer(db, sha256, result, now)
                db.commit()
                summary["asked"] += 1

                with _lock:
                    _state["asked_today"] += 1

                if result.verdict == "malicious":
                    summary["malicious"] += 1

                pause(gap)

            summary["findings"] = _raise_findings(db, organization_ids, window_start)
            _record(last_run_at=now, last_error=_clip(error, 300))

    except Exception as exc:  # noqa: BLE001 - this check must never stop the API
        logger.warning("Reputation check failed: %s", exc)
        _record(last_run_at=now, last_error=_clip(f"{type(exc).__name__}: {exc}", 300))

    return summary


# ------------------------------------------------------------ for the page

def status_for(db: Any, organization_id: int, enabled: bool, owner_view: bool) -> dict[str, Any]:
    """What the Notifications page shows about the check."""
    from sqlalchemy import func

    from app.models.file_event import FileEvent
    from app.models.file_finding import FileFinding
    from app.models.file_reputation import FileReputation

    window_start = datetime.now(timezone.utc) - timedelta(days=EVENT_WINDOW_DAYS)

    recent = (
        db.query(FileEvent.sha256)
        .filter(
            FileEvent.organization_id == organization_id,
            FileEvent.event_type.in_(CHECKED_EVENT_TYPES),
            FileEvent.sha256.isnot(None),
            FileEvent.received_at >= window_start,
        )
        .distinct()
        .limit(2000)
        .all()
    )
    hashes = [row[0].lower() for row in recent if row[0]]

    checked = 0
    last_checked = None

    for start in range(0, len(hashes), 500):
        chunk = hashes[start:start + 500]
        count, newest = (
            db.query(func.count(FileReputation.sha256), func.max(FileReputation.last_checked_at))
            .filter(FileReputation.sha256.in_(chunk))
            .one()
        )
        checked += int(count or 0)

        if newest is not None and (last_checked is None or _aware(newest) > _aware(last_checked)):
            last_checked = newest

    known = (
        db.query(func.count(FileFinding.id))
        .filter(FileFinding.organization_id == organization_id, FileFinding.rule == "known_malware")
        .scalar()
        or 0
    )

    with _lock:
        last_error = _state["last_error"] if owner_view else None

    return {
        "configured": configured(),
        "enabled": enabled,
        "files_seen": len(hashes),
        "files_checked": checked,
        "last_checked_at": last_checked,
        "known_malware_found": int(known),
        "last_error": last_error,
    }


def test_connection() -> dict[str, Any]:
    """Prove the key and the connection work, using the harmless EICAR test fingerprint."""
    if not configured():
        raise ReputationError("The MalwareBazaar key is not set on the server yet.")

    with _lock:
        last = _state["last_test_at"]
        now = datetime.now(timezone.utc)

        if last is not None and (now - last).total_seconds() < TEST_MIN_GAP_SECONDS:
            raise TooSoon("Please wait a few seconds before testing again.")

        _state["last_test_at"] = now

    result = lookup_hash(EICAR_SHA256)
    return {"ok": True, "test_file_listed": result.verdict == "malicious"}


# ------------------------------------------------------------------- loop

def _loop(session_factory: Callable[[], Any]) -> None:
    delay = float(FIRST_RUN_DELAY_SECONDS)

    while not _stop.is_set():
        if _stop.wait(delay):
            break

        try:
            check_pending(session_factory)
        except Exception as exc:  # noqa: BLE001
            _record(last_error=_clip(f"{type(exc).__name__}: {exc}", 300))

        delay = float(_int_env("REPUTATION_INTERVAL_SECONDS", 300, 20, 86_400))

    _record(running=False)


def start_reputation_checker(session_factory: Callable[[], Any] | None = None) -> None:
    """Start the background check. Does nothing if the server has no key."""
    global _thread

    if not configured():
        logger.info("File reputation check is off: MALWAREBAZAAR_AUTH_KEY is not set.")
        return

    with _lock:
        if _thread is not None and _thread.is_alive():
            return

    if session_factory is None:
        try:
            from app.database import SessionLocal
        except Exception as exc:  # noqa: BLE001
            logger.warning("File reputation check not started: %s", exc)
            return

        session_factory = SessionLocal

    _stop.clear()
    _record(running=True)

    _thread = threading.Thread(target=_loop, args=(session_factory,), name="file-reputation", daemon=True)
    _thread.start()


def stop_reputation_checker() -> None:
    _stop.set()

    if _thread is not None:
        _thread.join(timeout=2)
