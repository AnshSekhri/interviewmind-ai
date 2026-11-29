from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..ai.provider import get_provider
from ..auth import current_user
from ..config import get_settings
from ..db import Collection, InterviewSession, User, get_db
from ..errors import AppError
from ..interview import timer
from ..interview.orchestrator import Orchestrator
from ..interview.report import label_for, persist_report, to_markdown, to_pdf
from ..interview.state import Status
from ..schemas import AnswerSubmit, InterviewConfig
from ..views import session_summary, session_view

router = APIRouter(prefix="/api", tags=["interviews"])


def owned_session(db: Session, user: User, sid: str) -> InterviewSession:
    s = db.get(InterviewSession, sid)
    if s is None or s.user_id != user.id:  # 404 (not 403) so ids of other users are not revealed
        raise AppError(404, "not_found", "Interview not found.")
    return s


def _orch(db: Session) -> Orchestrator:
    return Orchestrator(db, get_provider())


@router.post("/interviews", status_code=201)
def create_interview(cfg: InterviewConfig, user: User = Depends(current_user), db: Session = Depends(get_db)):
    since = datetime.now(timezone.utc) - timedelta(days=1)
    made = db.scalar(select(func.count()).select_from(InterviewSession).where(
        InterviewSession.user_id == user.id, InterviewSession.created_at >= since, InterviewSession.is_sample.is_(False))) or 0
    if made >= get_settings().max_interviews_per_day:
        raise AppError(429, "daily_limit", f"Daily limit of {get_settings().max_interviews_per_day} interviews reached. Try again tomorrow.")
    s = _orch(db).create(user, cfg)
    return session_view(db, s)


@router.get("/interviews")
def list_interviews(user: User = Depends(current_user), db: Session = Depends(get_db), limit: int = 100):
    rows = db.scalars(select(InterviewSession).where(InterviewSession.user_id == user.id)
                      .order_by(InterviewSession.created_at.desc()).limit(max(1, min(limit, 200)))).all()
    return {"interviews": [session_summary(s) for s in rows]}


@router.get("/interviews/{sid}")
def get_interview(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = owned_session(db, user, sid)
    _orch(db).refresh(s)
    return session_view(db, s)


@router.post("/interviews/{sid}/start")
def start_interview(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = _orch(db).start(owned_session(db, user, sid))
    return session_view(db, s)


@router.post("/interviews/{sid}/answer")
def answer(sid: str, body: AnswerSubmit, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = owned_session(db, user, sid)
    result = _orch(db).submit_answer(s, body)
    db.refresh(s)
    return {"result": result, "session": session_view(db, s)}


@router.post("/interviews/{sid}/next")
def next_question(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Skip the current question and move to the next one."""
    s = owned_session(db, user, sid)
    result = _orch(db).skip(s)
    db.refresh(s)
    return {"result": result, "session": session_view(db, s)}


@router.post("/interviews/{sid}/pause")
def pause(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return session_view(db, _orch(db).pause(owned_session(db, user, sid)))


@router.post("/interviews/{sid}/resume")
def resume(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return session_view(db, _orch(db).resume(owned_session(db, user, sid)))


@router.post("/interviews/{sid}/complete")
def complete(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = owned_session(db, user, sid)
    reason = "time_up" if s.started_at and timer.is_expired(s) else "ended_early"
    return session_view(db, _orch(db).complete(s, reason))


@router.post("/interviews/{sid}/cancel")
def cancel(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return session_view(db, _orch(db).cancel(owned_session(db, user, sid)))


@router.delete("/interviews/{sid}", status_code=204)
def delete_interview(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    s = owned_session(db, user, sid)
    db.delete(s)
    db.commit()
    return Response(status_code=204)


def _report(db: Session, s: InterviewSession) -> dict:
    if s.status != Status.COMPLETED.value:
        raise AppError(409, "report_unavailable", "The report is available once the interview is completed.")
    if s.report is None:
        persist_report(db, s, get_provider())
        db.commit()
    return s.report.feedback_json


@router.get("/interviews/{sid}/report")
def get_report(sid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _report(db, owned_session(db, user, sid))


@router.get("/interviews/{sid}/report/export")
def export_report(sid: str, format: str = "json", user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = _report(db, owned_session(db, user, sid))
    name = f"interview-report-{sid[:8]}"
    if format == "json":
        import json
        return Response(json.dumps(data, indent=2), media_type="application/json",
                        headers={"Content-Disposition": f'attachment; filename="{name}.json"'})
    if format in ("md", "markdown"):
        return Response(to_markdown(data), media_type="text/markdown; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="{name}.md"'})
    if format == "pdf":
        return Response(to_pdf(data), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{name}.pdf"'})
    raise AppError(400, "bad_format", "format must be json, md or pdf.")


@router.get("/dashboard")
def dashboard(user: User = Depends(current_user), db: Session = Depends(get_db)):
    sessions = db.scalars(select(InterviewSession).where(InterviewSession.user_id == user.id)
                          .order_by(InterviewSession.created_at.desc())).all()
    completed = [s for s in sessions if s.status == "COMPLETED"]
    scored = [s.report.overall_score for s in completed if s.report and (s.state or {}).get("questions_answered", 0) > 0]
    agg: dict[str, list[float]] = defaultdict(list)
    weights: dict[str, int] = defaultdict(int)
    for s in completed:
        for topic, v in ((s.report.topic_scores if s.report else {}) or {}).items():
            agg[topic].append(v["score"] * v["questions"])
            weights[topic] += v["questions"]
    topics = sorted(({"topic": t, "score": round(sum(v) / weights[t], 1), "label": label_for(sum(v) / weights[t]),
                      "questions": weights[t]} for t, v in agg.items()), key=lambda x: -x["score"])
    n_collections = db.scalar(select(func.count()).select_from(Collection).where(Collection.user_id == user.id)) or 0
    return {
        "totals": {"interviews": len(sessions), "completed": len(completed),
                   "average_score": round(sum(scored) / len(scored), 1) if scored else None},
        "recent": [session_summary(s) for s in sessions[:5]], "topic_performance": topics, "collections": n_collections,
    }
