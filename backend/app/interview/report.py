"""Interview report generation and export (JSON / Markdown / PDF).

Every number in a report is computed from stored evaluations. Nothing is invented: topics the
candidate was never asked about do not appear, and skipped questions are listed but excluded
from averages.
"""
from __future__ import annotations

import io
import logging
from collections import Counter, defaultdict
from datetime import datetime, timezone

from pydantic import BaseModel, Field

from ..ai.provider import AIProvider, AIUnavailable
from ..db import InterviewReport, InterviewSession
from ..schemas import DIMENSION_LABELS
from .bank import bank_by_id, resources_for
from .difficulty import LEVEL_LABELS
from .timer import elapsed_seconds

log = logging.getLogger("interviewmind.report")

SKILLS = [("technical_correctness", "Technical correctness", "correctness"), ("conceptual_understanding", "Conceptual understanding", "conceptual"),
          ("problem_solving", "Problem-solving", "problem_solving"), ("practical_engineering", "Practical engineering", "practical"),
          ("communication", "Communication", "communication")]


def label_for(score: float) -> str:
    return "Strong" if score >= 80 else "Good" if score >= 65 else "Developing" if score >= 45 else "Needs improvement"


class Narrative(BaseModel):
    summary: str
    improvement_plan: list[str] = Field(min_length=1, max_length=8)


NARR_SYSTEM = """You are an interview coach writing a candidate's report summary from computed evaluation data.
Use only the data given. Do not invent scores, topics or events. Write a 3-4 sentence summary and 3-6 concrete, prioritised
improvement steps (each one sentence, naming the topic and the specific concepts to study)."""


def _items(session: InterviewSession) -> list[dict]:
    items = []
    for q in session.questions:
        a = q.answers[-1] if q.answers else None
        p, ev = q.payload or {}, (a.evaluation_json if a else {}) or {}
        ideal = p.get("ideal_answer") or ""
        if not ideal and p.get("bank_id"):
            b = bank_by_id(p["bank_id"])
            ideal = b.ideal if b else ""
        if not ideal and p.get("explanation"):
            ideal = p["explanation"]
        items.append({
            "seq": q.seq, "question_id": q.id, "kind": q.kind, "question": q.question_text, "topic": q.topic,
            "difficulty": q.difficulty, "difficulty_label": LEVEL_LABELS.get(q.difficulty, ""), "question_type": q.question_type,
            "answer": a.transcript if a else "", "answer_duration": a.answer_duration if a else 0.0,
            "input_mode": a.input_mode if a else None, "incomplete": bool(a and a.incomplete),
            "skipped": q.status == "skipped" or (a is None), "status": q.status,
            "score": round(a.score, 1) if a else None, "scores": ev.get("scores", {}), "feedback": ev.get("feedback", ""),
            "strengths": ev.get("strengths", []), "missing_concepts": ev.get("missing_concepts", []),
            "supported_concepts": ev.get("supported_concepts", []), "errors": ev.get("errors", []),
            "citations": ev.get("citations", []) or q.source_references, "ideal_answer": ideal,
            "options": p.get("options", []), "correct_ids": p.get("correct_ids", []),
            "resources": resources_for(q.topic), "ai_mode": ev.get("ai_mode", q.ai_mode),
            "expected_concepts": [c["name"] for c in p.get("concepts", [])][:8],
        })
    return items


def build_report_data(session: InterviewSession, provider: AIProvider | None = None) -> dict:
    items = _items(session)
    answered = [i for i in items if i["score"] is not None]
    st = session.state or {}
    w = lambda i: 1 + 0.25 * (i["difficulty"] - 1)  # noqa: E731  harder questions count a little more
    overall = round(sum(i["score"] * w(i) for i in answered) / sum(w(i) for i in answered), 1) if answered else 0.0

    skills = {}
    for key, label, dim in SKILLS:
        vals = [i["scores"][dim] for i in answered if dim in i["scores"]]
        skills[key] = {"label": label, "score": round(sum(vals) / (5 * len(vals)) * 100, 1) if vals else None, "samples": len(vals)}
    extra = {}
    for dim in ("depth", "tradeoffs"):
        vals = [i["scores"][dim] for i in answered if dim in i["scores"]]
        extra[dim] = {"label": DIMENSION_LABELS[dim], "score": round(sum(vals) / (5 * len(vals)) * 100, 1) if vals else None, "samples": len(vals)}

    by_topic: dict[str, list[dict]] = defaultdict(list)
    for i in answered:
        by_topic[i["topic"]].append(i)
    topic_scores = {t: {"score": round(sum(x["score"] for x in v) / len(v), 1), "label": label_for(sum(x["score"] for x in v) / len(v)),
                        "questions": len(v)} for t, v in by_topic.items()}

    miss, sup = Counter(), Counter()
    for i in answered:
        miss.update(i["missing_concepts"][:4])
        sup.update(i["supported_concepts"][:4])
    weakest = sorted(topic_scores.items(), key=lambda kv: kv[1]["score"])
    plan = []
    for t, d in weakest[:4]:
        if d["score"] >= 80:
            continue
        gaps = [m for i in by_topic[t] for m in i["missing_concepts"][:2]][:3]
        gap_txt = f" Focus on: {'; '.join(g[:90] for g in gaps)}." if gaps else ""
        res = resources_for(t)
        res_txt = f" Start with: {res[0]['title']}." if res else ""
        plan.append(f"{t} ({d['label']}, {d['score']:.0f}/100): review the fundamentals and practise explaining them aloud.{gap_txt}{res_txt}")
    if not plan and answered:
        plan.append("Your answers were consistently strong. Raise the difficulty, try expert-level or system-design formats, and add scenario practice.")
    if not answered:
        plan.append("No answers were evaluated in this session. Run a short interview to generate a personalised plan.")

    reason = st.get("completion_reason") or ("finished" if session.status == "COMPLETED" else session.status.lower())
    modes = sorted({i["ai_mode"] for i in answered if i.get("ai_mode")})
    live = any(m == "gemini" for m in modes)
    all_live = bool(modes) and all(m == "gemini" for m in modes)
    summary = (f"Overall score {overall:.0f}/100 across {len(answered)} evaluated answers"
               + (f"; strongest topic: {max(topic_scores, key=lambda t: topic_scores[t]['score'])}" if topic_scores else "") + "."
               + (f" Main gap: {weakest[0][0]}." if weakest and weakest[0][1]['score'] < 65 else ""))
    narrative_by = "template"
    if provider is not None and provider.is_live and answered:
        try:
            brief = {"overall": overall, "skills": {k: v["score"] for k, v in skills.items()}, "topics": {t: d["score"] for t, d in topic_scores.items()},
                     "top_missing_concepts": [m for m, _ in miss.most_common(6)], "top_supported_concepts": [m for m, _ in sup.most_common(5)],
                     "role": session.role, "level": session.experience_level}
            n = provider.generate_json(NARR_SYSTEM, f"Evaluation data (JSON): {brief}", Narrative, temperature=0.3)
            summary, plan, narrative_by = n.summary, n.improvement_plan, "gemini"
        except AIUnavailable:
            log.warning("Narrative generation failed; using template summary")

    cfg = session.config or {}
    return {
        "session_id": session.id, "generated_at": datetime.now(timezone.utc).isoformat(),
        "role": session.role, "experience_level": session.experience_level, "format": cfg.get("format"),
        "difficulty_setting": cfg.get("difficulty"), "mode": cfg.get("mode"), "knowledge_scope": cfg.get("knowledge_scope"),
        "completion": {"status": session.status, "reason": reason, "planned_questions": len(st.get("plan", [])),
                       "questions_asked": len(items), "questions_answered": len(answered),
                       "questions_skipped": len([i for i in items if i["skipped"]]),
                       "incomplete_answers": len([i for i in answered if i["incomplete"]]),
                       "configured_duration_seconds": session.duration_seconds, "duration_used_seconds": round(elapsed_seconds(session), 1)},
        "overall_score": overall, "overall_label": label_for(overall) if answered else "Not enough data",
        "skills": skills, "extra_dimensions": extra, "topic_scores": topic_scores, "summary": summary,
        "strengths": [c for c, _ in sup.most_common(6)], "gaps": [c for c, _ in miss.most_common(6)],
        "improvement_plan": plan, "difficulty_progression": st.get("difficulty_log", []),
        "final_level": LEVEL_LABELS.get(st.get("level", 2), ""), "questions": items,
        "ai": {"modes": modes, "live_evaluation": all_live, "partially_live": live and not all_live, "narrative_by": narrative_by,
               "note": ("All evaluations were produced by a live language model." if all_live else
                        "Some or all evaluations used the deterministic rule-based fallback (Mock AI mode), not a live language model."
                        if modes else "No evaluations recorded.")},
        "is_sample": session.is_sample,
    }


def persist_report(db, session: InterviewSession, provider: AIProvider | None = None) -> InterviewReport:
    data = build_report_data(session, provider)
    rep = session.report
    if rep is None:
        rep = InterviewReport(session_id=session.id)
        db.add(rep)
        session.report = rep
    rep.overall_score, rep.topic_scores, rep.feedback_json = data["overall_score"], data["topic_scores"], data
    return rep


# ---------------------------------------------------------------- exports
def to_markdown(d: dict) -> str:
    c = d["completion"]
    L = [f"# Interview Report: {d['role']}", "",
         f"*{d['experience_level'].replace('_', ' ').title()} · {d.get('format') or ''} · generated {d['generated_at'][:19].replace('T', ' ')} UTC*", ""]
    if d["ai"]["note"]:
        L += [f"> **AI mode:** {d['ai']['note']}", ""]
    L += ["## Overall performance", "", f"- **Overall score:** {d['overall_score']:.0f}/100 ({d['overall_label']})",
          f"- **Status:** {c['status']} ({c['reason'].replace('_', ' ')})",
          f"- **Questions answered:** {c['questions_answered']} of {c['questions_asked']} asked ({c['questions_skipped']} skipped)",
          f"- **Duration used:** {c['duration_used_seconds'] / 60:.1f} of {c['configured_duration_seconds'] / 60:.0f} min", "", d["summary"], "",
          "## Skill breakdown", "", "| Skill | Score |", "|---|---|"]
    for v in d["skills"].values():
        L.append(f"| {v['label']} | {'n/a' if v['score'] is None else f'{v['score']:.0f}/100'} |")
    L += ["", "## Topic performance", "", "| Topic | Rating | Score | Questions |", "|---|---|---|---|"]
    for t, v in sorted(d["topic_scores"].items(), key=lambda kv: -kv[1]["score"]):
        L.append(f"| {t} | {v['label']} | {v['score']:.0f} | {v['questions']} |")
    L += ["", "## Improvement plan", ""] + [f"{n}. {s}" for n, s in enumerate(d["improvement_plan"], 1)]
    L += ["", "## Question-by-question feedback", ""]
    for q in d["questions"]:
        L += [f"### Q{q['seq']}. {q['question']}", f"*{q['topic']} · {q['difficulty_label']} · {q['question_type']}"
              + (" · follow-up" if q["kind"] == "followup" else "") + "*", ""]
        if q["skipped"]:
            L += ["_Skipped / not answered._", ""]
            continue
        L += [f"**Your answer:** {q['answer'] or '(selected option)'}" + (" _(incomplete)_" if q["incomplete"] else ""), "",
              f"**Score:** {q['score']:.0f}/100", "", f"**Feedback:** {q['feedback']}", ""]
        if q["strengths"]:
            L += ["**Strong points:** " + "; ".join(q["strengths"]), ""]
        if q["missing_concepts"]:
            L += ["**Missing concepts:** " + "; ".join(q["missing_concepts"]), ""]
        if q["ideal_answer"]:
            L += [f"**Suggested ideal answer:** {q['ideal_answer']}", ""]
        for s in q["citations"][:3]:
            L.append(f"- Source: {s.get('location') or s.get('document_name')}")
        if q["resources"]:
            L += ["**Study:** " + "; ".join(f"[{r['title']}]({r['url']})" if r["url"] else r["title"] for r in q["resources"]), ""]
    return "\n".join(L) + "\n"


def to_pdf(d: dict) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    from xml.sax.saxutils import escape as esc

    ss = getSampleStyleSheet()
    body = ParagraphStyle("b", parent=ss["BodyText"], fontSize=9.5, leading=13)
    small = ParagraphStyle("s", parent=body, fontSize=8.5, textColor=colors.HexColor("#555555"))
    h1, h2, h3 = ss["Title"], ss["Heading2"], ParagraphStyle("h3", parent=ss["Heading4"], spaceBefore=8)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                            title=f"Interview Report - {d['role']}")
    P = lambda t, s=body: Paragraph(esc(str(t)), s)  # noqa: E731
    c = d["completion"]
    story = [P(f"Interview Report: {d['role']}", h1), P(f"{d['experience_level'].replace('_', ' ').title()} · generated {d['generated_at'][:10]}", small),
             Spacer(1, 4), P(f"AI mode: {d['ai']['note']}", small), Spacer(1, 6), P("Overall performance", h2),
             P(f"Overall score: {d['overall_score']:.0f}/100 ({d['overall_label']})"),
             P(f"Questions answered: {c['questions_answered']} of {c['questions_asked']} asked · Duration: {c['duration_used_seconds'] / 60:.1f} of {c['configured_duration_seconds'] / 60:.0f} min · Status: {c['status']}"),
             Spacer(1, 3), P(d["summary"])]
    rows = [["Skill", "Score"]] + [[v["label"], "n/a" if v["score"] is None else f"{v['score']:.0f}/100"] for v in d["skills"].values()]
    story += [P("Skill breakdown", h2), _tbl(rows, Table, TableStyle, colors)]
    if d["topic_scores"]:
        rows = [["Topic", "Rating", "Score", "Qs"]] + [[t, v["label"], f"{v['score']:.0f}", str(v["questions"])]
                                                        for t, v in sorted(d["topic_scores"].items(), key=lambda kv: -kv[1]["score"])]
        story += [P("Topic performance", h2), _tbl(rows, Table, TableStyle, colors)]
    story += [P("Improvement plan", h2)] + [P(f"{n}. {s}") for n, s in enumerate(d["improvement_plan"], 1)]
    story += [P("Question-by-question feedback", h2)]
    for q in d["questions"]:
        story += [P(f"Q{q['seq']}. {q['question']}", h3), P(f"{q['topic']} · {q['difficulty_label']} · {q['question_type']}", small)]
        if q["skipped"]:
            story.append(P("Skipped / not answered.", small))
            continue
        story += [P(f"Your answer: {q['answer'] or '(selected option)'}"), P(f"Score: {q['score']:.0f}/100. {q['feedback']}")]
        if q["missing_concepts"]:
            story.append(P("Missing: " + "; ".join(q["missing_concepts"][:5]), small))
        if q["ideal_answer"]:
            story.append(P(f"Ideal answer: {q['ideal_answer']}", small))
    doc.build(story)
    return buf.getvalue()


def _tbl(rows, Table, TableStyle, colors):
    t = Table(rows, hAlign="LEFT")
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef0f4")), ("FONTSIZE", (0, 0), (-1, -1), 9),
                           ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#cccccc")), ("TOPPADDING", (0, 0), (-1, -1), 3),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
    return t
