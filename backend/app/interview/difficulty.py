"""Transparent adaptive-difficulty policy.

Levels: 1 foundational, 2 intermediate, 3 advanced, 4 expert.

Policy (applies only when difficulty == adaptive; fixed difficulties never change):
  * window = mean of the last 2 answer scores (0-100).
  * window >= 75 (and >= 2 answers since the last change) -> level + 1.
  * window <= 40 (and >= 2 answers since the last change) -> level - 1.
  * A single outstanding answer (>= 88 or <= 20) may move the level immediately.
  * Level is clamped to a band set by the candidate's declared experience.
Every change is appended to `difficulty_log` with its reason so the UI can explain it.
"""
from __future__ import annotations

from ..schemas import Difficulty, ExperienceLevel
from .state import InterviewState

LEVEL_LABELS = {1: "Foundational", 2: "Intermediate", 3: "Advanced", 4: "Expert"}
UP_THRESHOLD, DOWN_THRESHOLD = 75.0, 40.0
IMMEDIATE_UP, IMMEDIATE_DOWN = 88.0, 20.0
MIN_ANSWERS_BETWEEN_CHANGES = 2

_START = {ExperienceLevel.beginner: 1, ExperienceLevel.junior: 1, ExperienceLevel.mid_level: 2,
          ExperienceLevel.senior: 3, ExperienceLevel.expert: 3}
_BAND = {ExperienceLevel.beginner: (1, 3), ExperienceLevel.junior: (1, 3), ExperienceLevel.mid_level: (1, 4),
         ExperienceLevel.senior: (2, 4), ExperienceLevel.expert: (2, 4)}
_FIXED = {Difficulty.easy: 1, Difficulty.medium: 2, Difficulty.hard: 3}


def starting_level(difficulty: Difficulty, experience: ExperienceLevel) -> int:
    if difficulty in _FIXED:
        lvl = _FIXED[difficulty]
        # "hard" for senior/expert candidates means expert-depth questions
        if difficulty == Difficulty.hard and experience in (ExperienceLevel.senior, ExperienceLevel.expert):
            lvl = 4
        return lvl
    return _START[experience]


def adjust_level(state: InterviewState, difficulty: Difficulty, experience: ExperienceLevel) -> tuple[int, str | None]:
    """Return (new_level, reason). Mutates nothing; the caller applies and logs the change."""
    if difficulty != Difficulty.adaptive or not state.scores:
        return state.level, None
    lo, hi = _BAND[experience]
    last = state.scores[-1]
    window = state.scores[-2:]
    mean = sum(window) / len(window)
    since = state.answers_since_level_change
    new, reason = state.level, None
    if last >= IMMEDIATE_UP or (since >= MIN_ANSWERS_BETWEEN_CHANGES and mean >= UP_THRESHOLD):
        new = min(hi, state.level + 1)
        if new != state.level:
            reason = (f"Strong answer ({last:.0f}/100): raising depth to {LEVEL_LABELS[new]}." if last >= IMMEDIATE_UP
                      else f"Recent average {mean:.0f}/100 is at or above {UP_THRESHOLD:.0f}: raising depth to {LEVEL_LABELS[new]}.")
    elif last <= IMMEDIATE_DOWN or (since >= MIN_ANSWERS_BETWEEN_CHANGES and mean <= DOWN_THRESHOLD):
        new = max(lo, state.level - 1)
        if new != state.level:
            reason = (f"Very weak answer ({last:.0f}/100): reinforcing fundamentals at {LEVEL_LABELS[new]} level." if last <= IMMEDIATE_DOWN
                      else f"Recent average {mean:.0f}/100 is at or below {DOWN_THRESHOLD:.0f}: easing to {LEVEL_LABELS[new]}.")
    return new, reason


def apply_adjustment(state: InterviewState, difficulty: Difficulty, experience: ExperienceLevel) -> None:
    new, reason = adjust_level(state, difficulty, experience)
    if reason:
        state.difficulty_log.append({"at_question": state.questions_answered, "from": state.level, "to": new,
                                     "reason": reason})
        state.level = new
        state.answers_since_level_change = 0
