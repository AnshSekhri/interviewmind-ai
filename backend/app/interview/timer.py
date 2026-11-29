"""Server-authoritative interview timer.

Time is derived from timestamps (started_at, paused_at, paused_total_seconds), never from a
counter, so it survives page refreshes, tab throttling and server restarts.
"""
from __future__ import annotations

from datetime import datetime, timezone

from ..db import InterviewSession, aware

WARNING_THRESHOLDS = (300, 60, 15)  # seconds remaining


def _now() -> datetime:
    return datetime.now(timezone.utc)


def elapsed_seconds(s: InterviewSession, at: datetime | None = None) -> float:
    started = aware(s.started_at)
    if started is None:
        return 0.0
    at = at or _now()
    end = aware(s.completed_at) or aware(s.paused_at) or at
    return max(0.0, (end - started).total_seconds() - (s.paused_total_seconds or 0.0))


def remaining_seconds(s: InterviewSession, at: datetime | None = None) -> float:
    return max(0.0, s.duration_seconds - elapsed_seconds(s, at))


def is_expired(s: InterviewSession, at: datetime | None = None) -> bool:
    return s.started_at is not None and remaining_seconds(s, at) <= 0.0


def start(s: InterviewSession, at: datetime | None = None) -> None:
    s.started_at = at or _now()


def pause(s: InterviewSession, at: datetime | None = None) -> None:
    if s.paused_at is None:
        s.paused_at = at or _now()


def resume(s: InterviewSession, at: datetime | None = None) -> None:
    if s.paused_at is not None:
        at = at or _now()
        s.paused_total_seconds = (s.paused_total_seconds or 0.0) + max(0.0, (at - aware(s.paused_at)).total_seconds())
        s.paused_at = None


def warnings_reached(s: InterviewSession, at: datetime | None = None) -> list[int]:
    rem = remaining_seconds(s, at)
    return [t for t in WARNING_THRESHOLDS if rem <= t]


def snapshot(s: InterviewSession, question_started_elapsed: float | None = None) -> dict:
    """Timer view sent to the client. The client counts down locally and re-syncs from this."""
    el = elapsed_seconds(s)
    out = {
        "duration_seconds": s.duration_seconds,
        "elapsed_seconds": round(el, 2),
        "remaining_seconds": round(max(0.0, s.duration_seconds - el), 2),
        "paused": s.paused_at is not None,
        "running": s.started_at is not None and s.completed_at is None and s.paused_at is None,
        "warnings_reached": warnings_reached(s),
        "server_time": _now().isoformat(),
    }
    if question_started_elapsed is not None:
        out["question_elapsed_seconds"] = round(max(0.0, el - question_started_elapsed), 2)
    return out
