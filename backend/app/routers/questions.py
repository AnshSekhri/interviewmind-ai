from __future__ import annotations

import random
from collections import defaultdict

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai.provider import get_provider
from ..auth import current_user
from ..db import SavedQuestion, User, get_db
from ..errors import AppError
from ..interview.bank import ALL_TOPICS, BANK, bank_by_id
from ..interview.questions import Draft, kb_question
from ..rag.retrieval import owned_collection_ids
from ..schemas import QuestionGenerateRequest, SavedQuestionIn

router = APIRouter(prefix="/api", tags=["questions"])


def saved_dict(q: SavedQuestion) -> dict:
    return {"id": q.id, "question_text": q.question_text, "topic": q.topic, "difficulty": q.difficulty, "question_type": q.question_type,
            "source_document": q.source_document, "source_section": q.source_section, "sources": q.sources,
            "expected_concepts": q.expected_concepts, "evaluation_rubric": q.evaluation_rubric, "options": q.options,
            "correct_ids": q.correct_ids, "explanation": q.explanation, "origin": q.origin, "builtin": False,
            "created_at": q.created_at.isoformat()}


def builtin_dict(b) -> dict:
    return {"id": f"builtin:{b.id}", "question_text": b.text, "topic": b.topic, "difficulty": b.level, "question_type": b.type,
            "source_document": "InterviewMind curated bank", "source_section": "", "sources": [],
            "expected_concepts": [n for n, _ in b.concepts], "evaluation_rubric": [{"criterion": f"Explains: {n}", "weight": 1.0} for n, _ in b.concepts],
            "options": [{"id": i, "text": t} for i, t in b.options], "correct_ids": b.correct, "explanation": b.explanation or b.ideal,
            "origin": "builtin", "builtin": True, "created_at": None}


def _owned(db: Session, user: User, qid: str) -> SavedQuestion:
    q = db.get(SavedQuestion, qid)
    if q is None or q.user_id != user.id:
        raise AppError(404, "not_found", "Question not found.")
    return q


@router.get("/questions")
def list_questions(q: str = "", topic: str = "", difficulty: int | None = None, question_type: str = "", source: str = "all",
                   user: User = Depends(current_user), db: Session = Depends(get_db)):
    """`source`: all | saved (yours) | builtin (curated bank) | ai | manual."""
    out: list[dict] = []
    if source in ("all", "saved", "ai", "manual"):
        stmt = select(SavedQuestion).where(SavedQuestion.user_id == user.id)
        if source in ("ai", "manual"):
            stmt = stmt.where(SavedQuestion.origin == source)
        out += [saved_dict(x) for x in db.scalars(stmt.order_by(SavedQuestion.created_at.desc())).all()]
    if source in ("all", "builtin"):
        out += [builtin_dict(b) for b in BANK]
    needle = q.strip().lower()
    res = [x for x in out
           if (not needle or needle in x["question_text"].lower() or needle in x["topic"].lower() or needle in x["source_document"].lower())
           and (not topic or x["topic"].lower() == topic.lower())
           and (difficulty is None or x["difficulty"] == difficulty)
           and (not question_type or x["question_type"] == question_type)]
    topics = sorted({x["topic"] for x in out if x["topic"]})
    return {"questions": res, "topics": topics, "total": len(res)}


@router.post("/questions", status_code=201)
def create_question(body: SavedQuestionIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.question_type in ("mcq", "multi_mcq", "assertion_reason"):
        ids = {o.id for o in body.options}
        if len(body.options) < 2 or not body.correct_ids or not set(body.correct_ids) <= ids:
            raise AppError(422, "invalid_mcq", "MCQs need at least two options and valid correct option ids.")
    row = SavedQuestion(user_id=user.id, **{**body.model_dump(), "sources": [s.model_dump() for s in body.sources],
                                              "evaluation_rubric": [r.model_dump() for r in body.evaluation_rubric],
                                              "options": [o.model_dump() for o in body.options]})
    db.add(row)
    db.commit()
    return saved_dict(row)


@router.put("/questions/{qid}")
def update_question(qid: str, body: SavedQuestionIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = _owned(db, user, qid)
    data = body.model_dump()
    data["sources"] = [s.model_dump() for s in body.sources]
    data["evaluation_rubric"] = [r.model_dump() for r in body.evaluation_rubric]
    data["options"] = [o.model_dump() for o in body.options]
    for k, v in data.items():
        setattr(row, k, v)
    db.commit()
    return saved_dict(row)


@router.delete("/questions/{qid}", status_code=204)
def delete_question(qid: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.delete(_owned(db, user, qid))
    db.commit()
    return Response(status_code=204)


def draft_to_dict(d: Draft) -> dict:
    q = d.q
    first = q.sources[0] if q.sources else None
    return {"question_text": q.text, "topic": q.topic, "difficulty": q.difficulty, "question_type": q.question_type,
            "source_document": first.document_name if first else "", "source_section": first.section if first else "",
            "sources": [s.model_dump() for s in q.sources], "expected_concepts": q.expected_concepts,
            "evaluation_rubric": [r.model_dump() for r in q.rubric], "options": [o.model_dump() for o in q.options],
            "correct_ids": q.correct_option_ids, "explanation": q.explanation or q.ideal_answer, "origin": "ai",
            "ai_mode": d.ai_mode}


@router.post("/questions/generate")
def generate_questions(body: QuestionGenerateRequest, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Generate grounded questions from retrieved documentation. Results are NOT saved until you POST /api/questions."""
    owned_collection_ids(db, user.id, body.collection_ids)
    provider = get_provider()
    used: set[str] = set()
    asked: list[str] = []
    out: list[dict] = []
    for _ in range(body.count):
        d = kb_question(db, provider, user.id, body.collection_ids, body.topic, body.difficulty, body.question_type, used, asked, True)
        if d is None:
            break
        used.update(s.chunk_id for s in d.q.sources)
        asked.append(d.q.text)
        out.append(draft_to_dict(d))
    note = None
    if not out:
        note = "The selected documents do not contain enough relevant material for this request. Try another topic or add more documents."
    elif len(out) < body.count:
        note = f"Only {len(out)} grounded question(s) could be generated from the available material."
    return {"questions": out, "note": note, "ai_mode": "gemini" if provider.is_live else "mock-extractive",
            "disclaimer": None if provider.is_live else
            "Mock AI mode: questions are extracted deterministically from your documents with templates, not authored by a language model."}


# ---------------- MCQ practice mode ----------------
class PracticeGrade(BaseModel):
    answers: dict[str, list[str]] = Field(default_factory=dict, max_length=60)  # bank id -> selected option ids


@router.get("/practice/mcq")
def practice_set(topics: str = "", count: int = 8, seed: int | None = None, user: User = Depends(current_user)):
    """A set of MCQs WITHOUT answers. Grade with POST /api/practice/mcq/grade."""
    wanted = {t.strip().lower() for t in topics.split(",") if t.strip()}
    pool = [b for b in BANK if b.options and (not wanted or b.topic.lower() in wanted)]
    random.Random(seed).shuffle(pool)
    sel = pool[: max(1, min(count, 30))]
    return {"questions": [{"id": b.id, "text": b.text, "topic": b.topic, "difficulty": b.level, "question_type": b.type,
                           "multi": len(b.correct) > 1, "options": [{"id": i, "text": t} for i, t in b.options]} for b in sel],
            "available_topics": sorted({b.topic for b in BANK if b.options})}


@router.post("/practice/mcq/grade")
def practice_grade(body: PracticeGrade, user: User = Depends(current_user)):
    results, by_topic = [], defaultdict(lambda: [0, 0])
    for qid, sel in body.answers.items():
        b = bank_by_id(qid)
        if b is None or not b.options:
            continue
        ok = set(sel) == set(b.correct)
        by_topic[b.topic][1] += 1
        by_topic[b.topic][0] += int(ok)
        results.append({"id": qid, "correct": ok, "selected": sel, "correct_ids": b.correct, "explanation": b.explanation, "topic": b.topic})
    total = len(results)
    right = sum(r["correct"] for r in results)
    return {"results": results, "score": round(right / total * 100, 1) if total else None, "correct": right, "total": total,
            "by_topic": {t: {"correct": c, "total": n} for t, (c, n) in by_topic.items()}}


@router.get("/topics")
def topics():
    return {"topics": ALL_TOPICS}
