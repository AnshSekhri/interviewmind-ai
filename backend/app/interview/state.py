"""Interview lifecycle state machine + structured interview state.

CREATED -> CONFIGURED -> READY -> IN_PROGRESS -> WAITING_FOR_ANSWER <-> EVALUATING / ASKING_FOLLOWUP -> COMPLETED
Additional: PAUSED, CANCELLED, FAILED. Illegal transitions raise a 409 AppError.
The session `state` JSON (validated by `InterviewState`) is persisted on every change, so a
page refresh never loses progress.
"""
from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, Field

from ..errors import AppError


class Status(str, Enum):
    CREATED = "CREATED"
    CONFIGURED = "CONFIGURED"
    READY = "READY"
    IN_PROGRESS = "IN_PROGRESS"
    WAITING_FOR_ANSWER = "WAITING_FOR_ANSWER"
    EVALUATING = "EVALUATING"
    ASKING_FOLLOWUP = "ASKING_FOLLOWUP"
    PAUSED = "PAUSED"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    FAILED = "FAILED"


TERMINAL = {Status.COMPLETED, Status.CANCELLED, Status.FAILED}
_ACTIVE = {Status.IN_PROGRESS, Status.WAITING_FOR_ANSWER, Status.EVALUATING, Status.ASKING_FOLLOWUP, Status.PAUSED}

ALLOWED: dict[Status, set[Status]] = {
    Status.CREATED: {Status.CONFIGURED, Status.CANCELLED, Status.FAILED},
    Status.CONFIGURED: {Status.READY, Status.CANCELLED, Status.FAILED},
    Status.READY: {Status.IN_PROGRESS, Status.CANCELLED, Status.FAILED},
    Status.IN_PROGRESS: {Status.WAITING_FOR_ANSWER, Status.PAUSED, Status.COMPLETED, Status.CANCELLED, Status.FAILED},
    Status.WAITING_FOR_ANSWER: {Status.EVALUATING, Status.ASKING_FOLLOWUP, Status.PAUSED, Status.COMPLETED, Status.CANCELLED, Status.FAILED},
    Status.EVALUATING: {Status.ASKING_FOLLOWUP, Status.WAITING_FOR_ANSWER, Status.COMPLETED, Status.CANCELLED, Status.FAILED},
    Status.ASKING_FOLLOWUP: {Status.WAITING_FOR_ANSWER, Status.COMPLETED, Status.CANCELLED, Status.FAILED},
    Status.PAUSED: {Status.WAITING_FOR_ANSWER, Status.COMPLETED, Status.CANCELLED, Status.FAILED},
    Status.COMPLETED: set(), Status.CANCELLED: set(), Status.FAILED: set(),
}


def check_transition(current: str, target: Status) -> None:
    cur = Status(current)
    if target not in ALLOWED[cur]:
        raise AppError(409, "invalid_state", f"Cannot move interview from {cur.value} to {target.value}.")


class PlanSlot(BaseModel):
    topic: str
    question_type: str
    phase: str  # core | advanced | practical


class InterviewState(BaseModel):
    """Persisted orchestration state (illustrative example in the project brief, validated here)."""
    plan: list[PlanSlot] = Field(default_factory=list)
    time_allocation: dict[str, int] = Field(default_factory=dict)  # phase -> seconds
    slot_index: int = 0
    current_question_id: str | None = None
    root_question_id: str | None = None
    followup_depth: int = 0
    questions_asked: int = 0
    questions_answered: int = 0
    level: int = 2
    difficulty_log: list[dict] = Field(default_factory=list)
    topics_covered: list[str] = Field(default_factory=list)
    asked_bank_ids: list[str] = Field(default_factory=list)
    asked_texts: list[str] = Field(default_factory=list)
    used_chunk_ids: list[str] = Field(default_factory=list)
    scores: list[float] = Field(default_factory=list)  # per answered question, in order
    answers_since_level_change: int = 0
    paused_from: str | None = None
    intro: str = ""
    closing: str = ""
    completion_reason: str | None = None  # finished | time_up | ended_early | no_content
    notices: list[str] = Field(default_factory=list)

    @classmethod
    def load(cls, raw: dict | None) -> "InterviewState":
        return cls.model_validate(raw or {})
