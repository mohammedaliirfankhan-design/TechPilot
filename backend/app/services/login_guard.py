"""
Sign-in protection: stops anyone from guessing passwords on the console.

Rules (defaults; each can be changed with an environment variable):
  - One email address: 5 failed sign-ins within 15 minutes
    -> sign-in for that email is locked for 15 minutes.
      (LOGIN_MAX_FAILS_PER_EMAIL, LOGIN_WINDOW_MINUTES, LOGIN_LOCK_MINUTES)
  - One IP address: 20 failed sign-ins within 15 minutes
    -> sign-in from that IP is locked for 15 minutes.
      (LOGIN_MAX_FAILS_PER_IP)
  - One IP address: at most 10 new accounts per hour.
      (REGISTER_MAX_PER_IP_PER_HOUR)
A successful sign-in clears the failures recorded for that email.

State lives in memory. The backend runs a single worker, so one process sees
every request; a restart clears all counters and locks.

Client IP: the backend is reachable only through Apache on 127.0.0.1, and
Apache appends the real client address as the LAST entry of X-Forwarded-For.
Earlier entries can be typed in by the client, so only the last one is used.
"""

from __future__ import annotations

import math
import os
import threading
import time
from collections import deque

from fastapi import HTTPException, Request, status


def _int_env(name: str, default: int) -> int:
    try:
        value = int(os.getenv(name, ""))
    except ValueError:
        return default
    return value if value > 0 else default


MAX_FAILS_PER_EMAIL = _int_env("LOGIN_MAX_FAILS_PER_EMAIL", 5)
MAX_FAILS_PER_IP = _int_env("LOGIN_MAX_FAILS_PER_IP", 20)
WINDOW_SECONDS = _int_env("LOGIN_WINDOW_MINUTES", 15) * 60
LOCK_SECONDS = _int_env("LOGIN_LOCK_MINUTES", 15) * 60
MAX_REGISTRATIONS_PER_IP = _int_env("REGISTER_MAX_PER_IP_PER_HOUR", 10)
REGISTER_WINDOW_SECONDS = 60 * 60

MAX_TRACKED_KEYS = 10_000
PRUNE_EVERY_SECONDS = 60


class _Limiter:
    """Counts events per key in a sliding window and locks keys that exceed it."""

    def __init__(self, max_events: int, window_seconds: int, lock_seconds: int):
        self.max_events = max_events
        self.window_seconds = window_seconds
        self.lock_seconds = lock_seconds
        self._events: dict[str, deque[float]] = {}
        self._locked_until: dict[str, float] = {}
        self._last_prune = 0.0
        self._mutex = threading.Lock()

    def _prune(self, now: float) -> None:
        if now - self._last_prune < PRUNE_EVERY_SECONDS and len(self._events) < MAX_TRACKED_KEYS:
            return
        self._last_prune = now

        for key in [k for k, until in self._locked_until.items() if until <= now]:
            del self._locked_until[key]

        cutoff = now - self.window_seconds
        for key in list(self._events):
            events = self._events[key]
            while events and events[0] <= cutoff:
                events.popleft()
            if not events:
                del self._events[key]

        # Still too many keys (e.g. a flood of random emails): drop the oldest.
        if len(self._events) > MAX_TRACKED_KEYS:
            oldest = sorted(self._events, key=lambda k: self._events[k][-1])
            for key in oldest[: len(self._events) - MAX_TRACKED_KEYS]:
                del self._events[key]

    def retry_after(self, key: str, now: float | None = None) -> int:
        """Seconds until this key may try again (0 = allowed now)."""
        now = time.monotonic() if now is None else now
        with self._mutex:
            self._prune(now)
            until = self._locked_until.get(key)
            if until is None or until <= now:
                return 0
            return max(1, math.ceil(until - now))

    def record(self, key: str, now: float | None = None) -> None:
        """Record one event; lock the key when it reaches the limit."""
        now = time.monotonic() if now is None else now
        with self._mutex:
            self._prune(now)
            events = self._events.setdefault(key, deque())
            cutoff = now - self.window_seconds
            while events and events[0] <= cutoff:
                events.popleft()
            events.append(now)
            if len(events) >= self.max_events:
                self._locked_until[key] = now + self.lock_seconds
                del self._events[key]

    def clear(self, key: str) -> None:
        with self._mutex:
            self._events.pop(key, None)
            self._locked_until.pop(key, None)

    def reset(self) -> None:
        with self._mutex:
            self._events.clear()
            self._locked_until.clear()


_email_failures = _Limiter(MAX_FAILS_PER_EMAIL, WINDOW_SECONDS, LOCK_SECONDS)
_ip_failures = _Limiter(MAX_FAILS_PER_IP, WINDOW_SECONDS, LOCK_SECONDS)
_ip_registrations = _Limiter(MAX_REGISTRATIONS_PER_IP, REGISTER_WINDOW_SECONDS, REGISTER_WINDOW_SECONDS)


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        last = forwarded.split(",")[-1].strip()
        if last:
            return last
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _email_key(email: str) -> str:
    return "email:" + (email or "").strip().lower()


def _ip_key(request: Request) -> str:
    return "ip:" + client_ip(request)


def _too_many(seconds: int, what: str) -> HTTPException:
    minutes = max(1, math.ceil(seconds / 60))
    unit = "minute" if minutes == 1 else "minutes"
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail=f"Too many {what}. Please try again in {minutes} {unit}.",
        headers={"Retry-After": str(seconds)},
    )


def check_login_allowed(request: Request, email: str) -> None:
    """Raise 429 if this email or this IP is currently locked."""
    wait = max(
        _email_failures.retry_after(_email_key(email)),
        _ip_failures.retry_after(_ip_key(request)),
    )
    if wait:
        raise _too_many(wait, "failed sign-in attempts")


def record_login_failure(request: Request, email: str) -> None:
    _email_failures.record(_email_key(email))
    _ip_failures.record(_ip_key(request))


def record_login_success(email: str) -> None:
    _email_failures.clear(_email_key(email))


def check_register_allowed(request: Request) -> None:
    """Allow at most MAX_REGISTRATIONS_PER_IP account attempts per hour per IP."""
    key = _ip_key(request)
    wait = _ip_registrations.retry_after(key)
    if wait:
        raise _too_many(wait, "new accounts from this network")
    _ip_registrations.record(key)


def reset_all() -> None:
    """Clear every counter and lock (used by tests)."""
    for limiter in (_email_failures, _ip_failures, _ip_registrations):
        limiter.reset()
