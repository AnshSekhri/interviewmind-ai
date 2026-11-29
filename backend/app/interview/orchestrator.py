"""Interview orchestration engine.

Coordinates the separate components (planner, question generator, state machine, evaluator,
follow-up policy, difficulty controller, timer, report) around persisted session state. All
mutating methods persist before returning, so a page refresh resumes exactly where it was.
"""
from __future__ import annotations

import logging
import random
from datetime import datetime, timezone

from sqlalchemy.orm import Session

from ..ai.provider import AIProvider, AIUnavailable, get_provider
from ..db import InterviewAnswer, InterviewQuestion, InterviewSession, User
from ..errors import AppError
from ..rag.retrieval import owned_collection_ids
from ..schemas import AnswerSubmit, InterviewConfig, InterviewFormat, KnowledgeScope
from . import difficulty as diff
from . import timer
from .bank import canonical_topic
from .evaluator import QContext, evaluate_answer, parse_mcq_selection
from .followup import Decision, decide, generate_followup
from .planner import build_plan, closing_text, intro_text, uses_knowledge_base
from .questions import Draft, draft_from_bank, kb_question, llm_general_question, pick_bank, template_question
from .report import persist_report
from .state import InterviewState, Status, TERMINAL, check_transition

log = logging.getLogger("interviewmind.orchestrator")
MIN_SECONDS_FOR_NEW_QUESTION = 40
MCQ_TYPES = ("mcq", "multi_mcq", "assertion_reason")
LATE_ANSWER_SECONDS = 120  # an answer still in flight when time expires is accepted (marked incomplete)


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Orchestrator:
    def __init__(self, db: Session, provider: AIProvider | None = None):
        self.db = db
        self.provider = provider or get_provider()

    # ------------------------------------------------------------ helpers
    def _cfg(self, s: InterviewSession) -> InterviewConfig:
        return InterviewConfig.model_validate(s.config)

    def _state(self, s: InterviewSession) -> InterviewState:
        return InterviewState.load(s.state)

    def _save(self, s: InterviewSession, st: InterviewState) -> None:
        s.state = st.model_dump()
        self.db.add(s)
        self.db.commit()

    def _transition(self, s: InterviewSession, target: Status) -> None:
        check_transition(s.status, target)
        s.status = target.value

    def _current_question(self, s: InterviewSession, st: InterviewState) -> InterviewQuestion | None:
        return self.db.get(InterviewQuestion, st.current_question_id) if st.current_question_id else None

    # ------------------------------------------------------------ lifecycle
    def create(self, user: User, cfg: InterviewConfig) -> InterviewSession:
        if cfg.collection_ids:
            owned_collection_ids(self.db, user.id, cfg.collection_ids)
        if cfg.knowledge_scope != KnowledgeScope.general and not cfg.collection_ids:
            raise AppError(422, "knowledge_required", "Select at least one knowledge collection, or choose 'General technical interview'.")
        if cfg.format == InterviewFormat.documentation and not cfg.collection_ids:
            raise AppError(422, "knowledge_required", "Documentation-based interviews need a knowledge collection.")
        s = InterviewSession(user_id=user.id, role=cfg.role, experience_level=cfg.experience_level.value,
                             duration_seconds=cfg.duration_minutes * 60, status=Status.CREATED.value,
                             config=cfg.model_dump(mode="json"), ai_mode="gemini" if self.provider.is_live else "mock")
        self.db.add(s)
        self.db.flush()
        self._transition(s, Status.CONFIGURED)
        slots, alloc = build_plan(cfg)
        st = InterviewState(plan=slots, time_allocation=alloc, level=diff.starting_level(cfg.difficulty, cfg.experience_level),
                            intro=intro_text(cfg, len(slots)))
        if cfg.format == InterviewFormat.documentation and cfg.knowledge_scope == KnowledgeScope.general:
            st.notices.append("Documentation interviews always use your knowledge collection as the primary source.")
        self._transition(s, Status.READY)
        self._save(s, st)
        return s

    def start(self, s: InterviewSession) -> InterviewSession:
        check_transition(s.status, Status.IN_PROGRESS)
        cfg, st = self._cfg(s), self._state(s)
        timer.start(s)
        self._transition(s, Status.IN_PROGRESS)
        q = self._next_root(s, cfg, st)
        if q is None:
            # nothing could be generated (e.g. strict KB with no relevant content): roll back to READY
            s.started_at, s.status = None, Status.READY.value
            self._save(s, st)
            raise AppError(422, "insufficient_knowledge", "The selected knowledge base does not contain enough relevant material for this interview. "
                           "Add documents or topics that match, or switch to 'Knowledge Base + General Knowledge'.")
        self._transition(s, Status.WAITING_FOR_ANSWER)
        self._save(s, st)
        return s

    def pause(self, s: InterviewSession) -> InterviewSession:
        st = self._state(s)
        self._expire_if_needed(s)
        if s.status == Status.COMPLETED.value:
            return s
        if s.status != Status.WAITING_FOR_ANSWER.value:
            raise AppError(409, "invalid_state", f"Cannot pause while {s.status}.")
        st.paused_from = s.status
        self._transition(s, Status.PAUSED)
        timer.pause(s)
        self._save(s, st)
        return s

    def resume(self, s: InterviewSession) -> InterviewSession:
        if s.status != Status.PAUSED.value:
            raise AppError(409, "invalid_state", "Interview is not paused.")
        st = self._state(s)
        timer.resume(s)
        self._transition(s, Status.WAITING_FOR_ANSWER)
        st.paused_from = None
        self._save(s, st)
        return s

    def cancel(self, s: InterviewSession) -> InterviewSession:
        if Status(s.status) in TERMINAL:
            raise AppError(409, "invalid_state", "Interview already finished.")
        timer.resume(s)
        self._transition(s, Status.CANCELLED)
        s.completed_at = _now()
        self.db.commit()
        return s

    def complete(self, s: InterviewSession, reason: str = "ended_early") -> InterviewSession:
        """Finish the session, preserving whatever has been answered, and build the report."""
        if s.status == Status.COMPLETED.value:
            return s
        if Status(s.status) in TERMINAL or s.started_at is None:
            raise AppError(409, "invalid_state", "Interview has not started or was cancelled.")
        st = self._state(s)
        cur = self._current_question(s, st)
        if cur is not None and cur.status == "asked":
            cur.status = "expired" if reason == "time_up" else "skipped"
        timer.resume(s)
        self._transition(s, Status.COMPLETED)
        s.completed_at = _now()
        st.completion_reason, st.closing, st.current_question_id = reason, closing_text(reason), None
        s.state = st.model_dump()
        self.db.flush()
        self.db.expire_all()  # reload questions/answers so the report sees everything just written
        persist_report(self.db, s, self.provider)
        self.db.commit()
        return s

    def _expire_if_needed(self, s: InterviewSession) -> bool:
        if Status(s.status) in (Status.WAITING_FOR_ANSWER, Status.IN_PROGRESS, Status.PAUSED) and timer.is_expired(s):
            if s.status == Status.PAUSED.value:
                return False  # paused clocks do not advance
            self.complete(s, "time_up")
            return True
        return False

    def refresh(self, s: InterviewSession) -> InterviewSession:
        """Called on reads: lazily finalise sessions whose time ran out (e.g. the tab was closed)."""
        if s.status == Status.WAITING_FOR_ANSWER.value and timer.elapsed_seconds(s) > s.duration_seconds + LATE_ANSWER_SECONDS:
            self.complete(s, "time_up")
        return s

    # ------------------------------------------------------------ question flow
    def _record_question(self, s: InterviewSession, st: InterviewState, d: Draft, kind: str, parent: str | None) -> InterviewQuestion:
        q = InterviewQuestion(
            session_id=s.id, seq=st.questions_asked + 1, parent_question_id=parent, kind=kind, question_text=d.q.text,
            topic=d.q.topic, difficulty=d.q.difficulty, question_type=d.q.question_type, payload=d.payload(),
            source_references=[x.model_dump() for x in d.q.sources], evaluation_rubric=[r.model_dump() for r in d.q.rubric],
            asked_at_elapsed=timer.elapsed_seconds(s), ai_mode=d.ai_mode)
        self.db.add(q)
        self.db.flush()
        st.questions_asked += 1
        st.current_question_id = q.id
        st.asked_texts.append(d.q.text)
        if d.q.bank_id:
            st.asked_bank_ids.append(d.q.bank_id)
        for src in d.q.sources:
            if src.chunk_id and src.chunk_id not in st.used_chunk_ids:
                st.used_chunk_ids.append(src.chunk_id)
        if d.q.topic and d.q.topic not in st.topics_covered:
            st.topics_covered.append(d.q.topic)
        if kind == "root":
            st.root_question_id, st.followup_depth = q.id, 0
        return q

    def _draft_for_slot(self, s: InterviewSession, cfg: InterviewConfig, st: InterviewState, topic: str, qtype: str,
                        slot_i: int) -> Draft | None:
        level = max(1, min(4, st.level))
        strict = cfg.knowledge_scope == KnowledgeScope.strict or cfg.format == InterviewFormat.documentation
        kb_slot = uses_knowledge_base(cfg) and (strict or slot_i % 3 != 2)  # kb+general: every third slot is general knowledge
        if kb_slot:
            query = "" if topic in ("Knowledge base", "Documentation") else topic
            d = kb_question(self.db, self.provider, s.user_id, cfg.collection_ids, query, level, qtype,
                            set(st.used_chunk_ids), st.asked_texts, strict, cfg.role)
            if d is not None:
                return d
            if strict:
                st.notices.append(f"No sufficiently relevant material found in your knowledge base for '{topic}'. Skipping it, since strict mode never asks unsupported questions.")
                return None
        # general technical knowledge
        hint = ""
        if st.scores and st.scores[-1] < 50:
            hint = "The candidate struggled on the previous question; keep this one clear and fair."
        if self.provider.is_live:
            try:
                return llm_general_question(self.provider, cfg, topic, level, qtype if qtype != "documentation" else "conceptual",
                                           st.asked_texts, hint)
            except AIUnavailable as e:
                log.warning("LLM question generation failed, using curated bank: %s", e)
        b = pick_bank(topic, level, qtype, set(st.asked_bank_ids), random.Random(f"{s.id}-{len(st.asked_texts)}"))
        if b is None and qtype in ("mcq", "multi_mcq", "behavioral"):
            b = pick_bank(topic, level, "conceptual", set(st.asked_bank_ids))
        if b is not None:
            d = draft_from_bank(b)
            d.q.difficulty = b.level
            return d
        # topic without curated coverage
        other = [t for t in (canonical_topic(x) for x in cfg.topics) if t != topic]
        for t in other:
            b = pick_bank(t, level, qtype, set(st.asked_bank_ids))
            if b:
                return draft_from_bank(b)
        return template_question(topic, level, cfg.role)

    def _next_root(self, s: InterviewSession, cfg: InterviewConfig, st: InterviewState) -> InterviewQuestion | None:
        """Pick the next planned slot and generate its question; skips slots that cannot be satisfied."""
        while st.slot_index < len(st.plan):
            if timer.remaining_seconds(s) < MIN_SECONDS_FOR_NEW_QUESTION and st.questions_asked > 0:
                return None
            slot = st.plan[st.slot_index]
            i = st.slot_index
            st.slot_index += 1
            d = self._draft_for_slot(s, cfg, st, slot.topic, slot.question_type, i)
            if d is None:
                continue
            if d.q.text in st.asked_texts:  # never repeat
                continue
            return self._record_question(s, st, d, "root", None)
        return None

    def _public_ctx(self, q: InterviewQuestion) -> QContext:
        return QContext.from_payload(q.question_text, q.topic, q.difficulty, q.question_type, q.payload or {})

    def submit_answer(self, s: InterviewSession, body: AnswerSubmit) -> dict:
        st, cfg = self._state(s), self._cfg(s)
        if s.status == Status.PAUSED.value:
            raise AppError(409, "paused", "Resume the interview before answering.")
        if s.status != Status.WAITING_FOR_ANSWER.value:
            raise AppError(409, "invalid_state", f"No question is waiting for an answer (status {s.status}).")
        q = self._current_question(s, st)
        if q is None or q.id != body.question_id:
            raise AppError(409, "stale_question", "That question is no longer active.")
        if q.status != "asked" or q.answers:
            raise AppError(409, "already_answered", "That question was already answered.")
        expired = timer.is_expired(s)
        if expired and timer.elapsed_seconds(s) - s.duration_seconds > LATE_ANSWER_SECONDS:
            self.complete(s, "time_up")
            raise AppError(409, "time_up", "The interview time limit was reached before this answer arrived.")
        incomplete = body.incomplete or expired
        ctx = self._public_ctx(q)
        selected: list[str] = []
        transcript = body.transcript.strip()
        if ctx.question_type in MCQ_TYPES and ctx.options:
            selected = [o for o in body.selected_option_ids if o in {x["id"] for x in ctx.options}]
            if not selected and transcript:
                selected = parse_mcq_selection(transcript, ctx.options)
            if not selected and not incomplete:
                raise AppError(422, "option_unclear", "I couldn't tell which option you chose. Please select an option or say, for example, “option B”.")
            if not transcript:
                transcript = "Selected: " + ", ".join(o.upper() for o in selected) if selected else ""
        elif not transcript and not incomplete:
            raise AppError(422, "empty_answer", "Please provide an answer, or skip the question.")

        self._transition(s, Status.EVALUATING)
        ev = evaluate_answer(self.provider, ctx, transcript, selected, incomplete)
        elapsed = timer.elapsed_seconds(s)
        a = InterviewAnswer(question_id=q.id, transcript=transcript, answer_duration=max(0.0, elapsed - q.asked_at_elapsed),
                            input_mode="option" if (body.input_mode == "option" or body.selected_option_ids) else body.input_mode,
                            incomplete=incomplete, evaluation_json=ev.model_dump(mode="json"), score=ev.overall)
        q.answers.append(a)
        q.status = "answered"
        st.questions_answered += 1
        st.scores.append(ev.overall)
        st.answers_since_level_change += 1
        diff.apply_adjustment(st, cfg.difficulty, cfg.experience_level)
        level_change = st.difficulty_log[-1] if st.difficulty_log and st.difficulty_log[-1]["at_question"] == st.questions_answered else None

        result: dict = {"evaluation": ev.model_dump(mode="json"), "level_change": level_change, "next": None, "completed": False,
                        "followup": None}
        if expired:
            s.state = st.model_dump()
            self.complete(s, "time_up")
            result["completed"], result["completion_reason"] = True, "time_up"
            return result

        root = self.db.get(InterviewQuestion, st.root_question_id) if st.root_question_id else q
        kinds_used = [x.get("kind", "") for x in (root.payload or {}).get("followups_used", [])] if root else []
        dec = decide(st, ev, timer.remaining_seconds(s), cfg, root.question_type if root else q.question_type, kinds_used)
        next_q: InterviewQuestion | None = None
        if dec.kind != "none":
            self._transition(s, Status.ASKING_FOLLOWUP)
            strict_kb = cfg.knowledge_scope == KnowledgeScope.strict and bool(cfg.collection_ids)
            fd = generate_followup(self.provider, ctx, transcript, ev, dec, cfg, st, strict_kb)
            if fd.q.text in st.asked_texts:
                dec = Decision("none", reason="Duplicate follow-up suppressed.")
            else:
                next_q = self._record_question(s, st, fd, "followup", root.id if root else q.id)
                st.followup_depth += 1
                if root is not None:
                    pl = dict(root.payload or {})
                    pl["followups_used"] = [*pl.get("followups_used", []), {"kind": dec.kind}]
                    root.payload = pl
                result["followup"] = {"kind": dec.kind, "reason": dec.reason}
                self._transition(s, Status.WAITING_FOR_ANSWER)
        if next_q is None:
            next_q = self._next_root(s, cfg, st)
            if next_q is None:
                reason = "time_up" if timer.remaining_seconds(s) < MIN_SECONDS_FOR_NEW_QUESTION else "finished"
                s.state = st.model_dump()
                self.complete(s, reason)
                result["completed"], result["completion_reason"] = True, reason
                return result
            self._transition(s, Status.WAITING_FOR_ANSWER)
        self._save(s, st)
        result["next"] = {"id": next_q.id}
        return result

    def skip(self, s: InterviewSession) -> dict:
        """Skip the current question (counts as skipped, not as a zero score) and move on."""
        st, cfg = self._state(s), self._cfg(s)
        if s.status != Status.WAITING_FOR_ANSWER.value:
            raise AppError(409, "invalid_state", f"Cannot skip while {s.status}.")
        q = self._current_question(s, st)
        if q is None:
            raise AppError(409, "invalid_state", "No active question.")
        q.status = "skipped"
        self._transition(s, Status.EVALUATING)
        next_q = self._next_root(s, cfg, st)
        if next_q is None:
            s.state = st.model_dump()
            self.complete(s, "finished")
            return {"completed": True, "next": None}
        self._transition(s, Status.WAITING_FOR_ANSWER)
        self._save(s, st)
        return {"completed": False, "next": {"id": next_q.id}}
