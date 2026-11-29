"""Demo mode: sample knowledge collection, question bank and a sample completed interview.

The sample interview is produced by running scripted answers through the *real* engine
with the deterministic (mock) evaluator, so the report reflects genuine pipeline output
for those scripted answers. It is flagged `is_sample` and labelled as such in the UI.
"""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai.provider import NullProvider, get_provider
from ..auth import current_user
from ..db import Collection, InterviewSession, SavedQuestion, User, get_db
from ..interview.bank import bank_by_id
from ..interview.orchestrator import Orchestrator
from ..interview.questions import kb_question
from ..rag.ingest import create_document_row, index_document
from ..rag.parsing import parse_bytes
from ..schemas import AnswerSubmit, Difficulty, InterviewConfig, InterviewFormat, KnowledgeScope
from .questions import draft_to_dict

router = APIRouter(prefix="/api/demo", tags=["demo"])
SAMPLES = Path(__file__).resolve().parent.parent.parent / "samples"


def _ensure_collection(db: Session, user: User) -> Collection:
    c = db.scalar(select(Collection).where(Collection.user_id == user.id, Collection.is_sample.is_(True)))
    if c:
        return c
    c = Collection(user_id=user.id, name="AI Engineering Handbook (sample)", is_sample=True, topic="AI Engineering",
                   description="Sample documentation on RAG, LLM evaluation/safety and agents, bundled for the demo.")
    db.add(c)
    db.commit()
    for f in sorted(SAMPLES.glob("*.md")):
        data = f.read_bytes()
        doc = create_document_row(db, c, f.name, "md", len(data))
        index_document(db, doc, parse_bytes(f.name, data, "md"))
        doc.processing_status = "ready"
        db.commit()
    return c


def _ensure_questions(db: Session, user: User, col: Collection) -> int:
    existing = db.scalars(select(SavedQuestion).where(SavedQuestion.user_id == user.id, SavedQuestion.source_document != "")).all()
    if existing:
        return len(existing)
    provider, used, asked, n = get_provider(), set(), [], 0
    for level, qtype in [(1, "conceptual"), (2, "conceptual"), (3, "conceptual"), (2, "mcq"), (2, "conceptual"), (3, "conceptual")]:
        d = kb_question(db, provider, user.id, [col.id], "", level, qtype, used, asked, True, "AI Engineer")
        if d is None:
            break
        used.update(s.chunk_id for s in d.q.sources)
        asked.append(d.q.text)
        data = draft_to_dict(d)
        data.pop("ai_mode", None)
        db.add(SavedQuestion(user_id=user.id, **data))
        n += 1
    db.commit()
    return n


def _ensure_sample_interview(db: Session, user: User, col: Collection) -> InterviewSession:
    existing = db.scalar(select(InterviewSession).where(InterviewSession.user_id == user.id, InterviewSession.is_sample.is_(True)))
    if existing:
        return existing
    cfg = InterviewConfig(role="AI Engineer", experience_level="mid_level", duration_minutes=10, format=InterviewFormat.ai_ml,
                          difficulty=Difficulty.adaptive, topics=["Retrieval-Augmented Generation", "Embeddings", "Vector databases"],
                          knowledge_scope=KnowledgeScope.general, mode="text")
    orch = Orchestrator(db, NullProvider())  # deterministic engine: sample is reproducible and never claims live AI
    s = orch.create(user, cfg)
    s.is_sample = True
    orch.start(s)
    from ..db import InterviewQuestion
    for step in range(9):
        db.refresh(s)
        if s.status != "WAITING_FOR_ANSWER":
            break
        qid = s.state["current_question_id"]
        q = db.get(InterviewQuestion, qid)
        p = q.payload or {}
        bank = bank_by_id(p.get("bank_id") or "")
        if p.get("options"):
            right = p.get("correct_ids", ["a"])
            wrong = next((o["id"] for o in p["options"] if o["id"] not in right), "a")
            body = AnswerSubmit(question_id=qid, selected_option_ids=[right[0] if step % 3 != 2 else wrong], input_mode="option")
        elif bank is not None and step % 3 == 0:
            body = AnswerSubmit(question_id=qid, transcript=bank.ideal + " In practice I would measure this with a small labelled set and watch the trade-offs between latency and cost.")
        elif bank is not None and step % 3 == 1:
            body = AnswerSubmit(question_id=qid, transcript=" ".join(bank.ideal.split()[: max(8, len(bank.ideal.split()) // 2)]) + ".")
        else:
            body = AnswerSubmit(question_id=qid, transcript="I'm not entirely sure, but I think it is mostly about making the model better.")
        orch.submit_answer(s, body)
    db.refresh(s)
    if s.status != "COMPLETED":
        orch.complete(s, "ended_early")
    return s


@router.post("/bootstrap")
def bootstrap(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Idempotently create the demo content for the current (guest) user."""
    col = _ensure_collection(db, user)
    n = _ensure_questions(db, user, col)
    sample = _ensure_sample_interview(db, user, col)
    return {"collection_id": col.id, "saved_questions": n, "sample_interview_id": sample.id,
            "note": "Sample interview was generated by running scripted answers through the real engine in Mock AI mode."}
