"""Serialisation of interview sessions for the client (never leaks answers, rubrics or prompts)."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from .ai.provider import ai_status
from .db import InterviewQuestion, InterviewSession
from .interview import timer
from .interview.difficulty import LEVEL_LABELS
from .interview.state import InterviewState


def public_question(q: InterviewQuestion, reveal: bool = False) -> dict:
    p = q.payload or {}
    out = {
        "id": q.id, "seq": q.seq, "kind": q.kind, "parent_question_id": q.parent_question_id, "text": q.question_text,
        "topic": q.topic, "difficulty": q.difficulty, "difficulty_label": LEVEL_LABELS.get(q.difficulty, ""),
        "question_type": q.question_type, "status": q.status, "ai_mode": q.ai_mode,
        "options": p.get("options", []) if q.question_type in ("mcq", "multi_mcq", "assertion_reason") else [], "multi": q.question_type == "multi_mcq" or len(p.get("correct_ids", [])) > 1,
        "sources": [{"document_name": s.get("document_name"), "section": s.get("section"), "page": s.get("page"),
                     "location": s.get("location")} for s in (q.source_references or [])],
        "asked_at_elapsed": q.asked_at_elapsed,
    }
    if reveal:
        out["correct_ids"] = p.get("correct_ids", [])
        out["explanation"] = p.get("explanation", "")
    return out


def session_view(db: Session, s: InterviewSession) -> dict:
    st = InterviewState.load(s.state)
    qs = db.scalars(select(InterviewQuestion).where(InterviewQuestion.session_id == s.id).order_by(InterviewQuestion.seq)).all()
    cur = next((q for q in qs if q.id == st.current_question_id), None)
    history = []
    for q in qs:
        if cur is not None and q.id == cur.id and q.status == "asked":
            continue
        a = q.answers[-1] if q.answers else None
        ev = (a.evaluation_json or {}) if a else {}
        history.append({
            "question": public_question(q, reveal=True),
            "answer": {"transcript": a.transcript, "input_mode": a.input_mode, "incomplete": a.incomplete,
                       "duration": round(a.answer_duration, 1)} if a else None,
            "evaluation": {"overall": ev.get("overall"), "scores": ev.get("scores"), "feedback": ev.get("feedback"),
                           "strengths": ev.get("strengths", []), "missing_concepts": ev.get("missing_concepts", []),
                           "ai_mode": ev.get("ai_mode")} if a else None,
        })
    plan_roots = len(st.plan)
    roots_asked = len([q for q in qs if q.kind == "root"])
    phase = st.plan[min(max(roots_asked - 1, 0), plan_roots - 1)].phase if plan_roots and roots_asked else "introduction"
    return {
        "id": s.id, "status": s.status, "role": s.role, "experience_level": s.experience_level, "config": s.config,
        "created_at": s.created_at.isoformat(), "started_at": s.started_at.isoformat() if s.started_at else None,
        "completed_at": s.completed_at.isoformat() if s.completed_at else None, "is_sample": s.is_sample,
        "ai": {**ai_status(), "session_mode": s.ai_mode},
        "timer": timer.snapshot(s, cur.asked_at_elapsed if cur else None),
        "progress": {"roots_asked": roots_asked, "planned_roots": plan_roots, "questions_asked": st.questions_asked,
                     "questions_answered": st.questions_answered, "phase": phase, "topics_covered": st.topics_covered,
                     "followup_depth": st.followup_depth},
        "difficulty": {"level": st.level, "label": LEVEL_LABELS.get(st.level, ""), "log": st.difficulty_log,
                       "setting": (s.config or {}).get("difficulty")},
        "time_allocation": st.time_allocation, "intro": st.intro, "closing": st.closing, "notices": st.notices,
        "completion_reason": st.completion_reason,
        "current_question": public_question(cur) if cur and cur.status == "asked" else None,
        "history": history,
    }


def session_summary(s: InterviewSession) -> dict:
    st = s.state or {}
    rep = s.report
    topics = list((rep.topic_scores or {}).keys()) if rep else st.get("topics_covered", [])
    scores = st.get("scores", [])
    return {
        "id": s.id, "role": s.role, "experience_level": s.experience_level, "status": s.status,
        "created_at": s.created_at.isoformat(), "completed_at": s.completed_at.isoformat() if s.completed_at else None,
        "duration_seconds": s.duration_seconds, "elapsed_seconds": round(timer.elapsed_seconds(s), 1),
        "score": rep.overall_score if rep else (round(sum(scores) / len(scores), 1) if scores else None),
        "topics": topics, "questions_answered": st.get("questions_answered", 0), "questions_asked": st.get("questions_asked", 0),
        "completion_reason": st.get("completion_reason"), "format": (s.config or {}).get("format"),
        "mode": (s.config or {}).get("mode"), "is_sample": s.is_sample, "ai_mode": s.ai_mode,
    }
