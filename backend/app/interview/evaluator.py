"""Rubric-based answer evaluation.

Two interchangeable paths produce the same `Evaluation` schema:
  * LLM path (Gemini): structured JSON against the 7-dimension rubric, grounded in the
    question's expected concepts and (for knowledge-base questions) retrieved source excerpts.
  * Heuristic path (mock mode / LLM failure): deterministic concept-coverage scoring. It is
    explicitly labelled `ai_mode="mock"` and NOT a language-model judgement.

Anti-verbosity guarantee: every dimension is capped by concept coverage, so long answers
that miss the expected concepts cannot score well, and short correct answers are not punished
below what their coverage earns.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field

from ..ai.embeddings import norm_tokens
from ..ai.provider import AIProvider, AIUnavailable
from ..schemas import (DIMENSION_WEIGHTS, DIMENSIONS, Evaluation, LlmEvaluation, SourceRef)

log = logging.getLogger("interviewmind.eval")

NO_ANSWER = re.compile(r"^\W*(i\s*(do not|don'?t|dont)\s*know|no idea|not sure|skip|pass|idk|no clue)\W*$", re.I)
PRACTICAL = re.compile(r"\b(for example|for instance|e\.g\.|in practice|in production|production|real[- ]world|deploy|monitor|metric|latency|"
                       r"i (built|used|implemented|would use|would add|would start)|we (used|built)|in my experience|at scale)\b", re.I)
STRUCTURE = re.compile(r"\b(first|firstly|second|then|next|after that|finally|because|therefore|so that|step|start by|begin by|"
                       r"i would|i'd|let me|to (do|solve|fix|diagnose))\b", re.I)
TRADEOFF = re.compile(r"\b(trade-?offs?|however|depends|versus|vs\.?|whereas|on the other hand|downside|upside|pros?|cons?|"
                      r"at the cost|compromise|alternatively|drawback|advantage|disadvantage)\b", re.I)
FILLER = re.compile(r"\b(um+|uh+|you know|kind of|sort of|basically|like)\b", re.I)


@dataclass
class QContext:
    text: str
    topic: str
    level: int = 2
    question_type: str = "conceptual"
    concepts: list[dict] = field(default_factory=list)  # {"name","keywords"}
    options: list[dict] = field(default_factory=list)
    correct_ids: list[str] = field(default_factory=list)
    explanation: str = ""
    ideal_answer: str = ""
    deepen_prompt: str = ""
    sources: list[dict] = field(default_factory=list)
    bank_id: str | None = None
    source_texts: list[str] = field(default_factory=list)  # full chunk text for KB grounding

    @classmethod
    def from_payload(cls, text: str, topic: str, level: int, qtype: str, payload: dict) -> "QContext":
        return cls(text=text, topic=topic, level=level, question_type=qtype,
                   concepts=payload.get("concepts", []), options=payload.get("options", []),
                   correct_ids=payload.get("correct_ids", []), explanation=payload.get("explanation", ""),
                   ideal_answer=payload.get("ideal_answer", ""), deepen_prompt=payload.get("deepen_prompt", ""), sources=payload.get("sources", []),
                   bank_id=payload.get("bank_id"), source_texts=payload.get("source_texts", []))


# ---------- concept matching ----------
def _phrase_coverage(answer_tokens: set[str], phrase: str) -> float:
    toks = set(norm_tokens(phrase))
    return (len(toks & answer_tokens) / len(toks)) if toks else 0.0


def match_concepts(answer: str, concepts: list[dict]) -> tuple[list[str], list[str]]:
    low = answer.lower()
    atoks = set(norm_tokens(answer))
    supported, missing = [], []
    for c in concepts:
        name, kws = c.get("name", ""), c.get("keywords", "")
        hit = False
        if kws:
            for kw in kws.split("|"):
                kw = kw.strip()
                if not kw:
                    continue
                try:
                    if re.search(r"\b" + kw, low):
                        hit = True
                        break
                except re.error:
                    if kw in low:
                        hit = True
                        break
        else:
            n = len(set(norm_tokens(name)))
            thr = c.get("threshold") or (0.6 if n <= 3 else 0.5)
            hit = _phrase_coverage(atoks, name) >= thr
        (supported if hit else missing).append(name)
    return supported, missing


def parse_mcq_selection(transcript: str, options: list[dict]) -> list[str]:
    """Infer chosen option ids (a, b, c...) from a verbal/typed answer. Returns [] when unclear."""
    t = transcript.lower().strip()
    ids = {o["id"] for o in options}
    found: set[str] = set()
    if m := re.fullmatch(r"\(?([a-h](?:\s*(?:,|and|&|\+)\s*[a-h])*)\)?[.!]?", t):
        found = set(re.split(r"\s*(?:,|and|&|\+)\s*", m.group(1)))
    else:
        for m in re.finditer(r"\b(?:options?|answers?|choices?|letters?)\s*(?:is|are|would be|:)?\s*"
                             r"\(?([a-h](?:\s*(?:,|and|&|\+)\s*[a-h])*)\)?(?![a-z])", t):
            found |= set(re.split(r"\s*(?:,|and|&|\+)\s*", m.group(1)))
    if not found:
        ordinals = {"first": "a", "second": "b", "third": "c", "fourth": "d", "fifth": "e"}
        for word, letter in ordinals.items():
            if re.search(rf"\b{word} (option|one|choice)\b", t):
                found.add(letter)
    if not found:  # match by option-text overlap
        at = set(norm_tokens(t))
        scored = sorted(((len(set(norm_tokens(o["text"])) & at) / max(1, len(set(norm_tokens(o["text"])))), o["id"])
                         for o in options), reverse=True)
        if scored and scored[0][0] >= 0.6 and (len(scored) < 2 or scored[0][0] - scored[1][0] > 0.2):
            found.add(scored[0][1])
    return sorted(found & ids)


def _overall(scores: dict[str, int]) -> float:
    ws = {d: DIMENSION_WEIGHTS[d] for d in scores}
    tot = sum(ws.values())
    return round(sum(scores[d] * ws[d] for d in scores) / (5 * tot) * 100, 1) if tot else 0.0


def _recommend(overall: float, missing: list[str]) -> tuple[str, str]:
    if overall >= 75:
        return "deepen", ""
    if overall > 40:
        return "clarify", missing[0] if missing else ""
    return "simplify", missing[0] if missing else ""


def evaluate_mcq(q: QContext, selected: list[str]) -> Evaluation:
    correct, sel = set(q.correct_ids), set(selected)
    if sel == correct:
        pts = 5
    elif sel and sel <= correct and len(correct) > 1:
        pts = round(5 * len(sel) / len(correct) * 0.6)  # partial credit, no wrong picks
    else:
        pts = 0
    scores = {"correctness": pts, "conceptual": pts}
    opts = {o["id"]: o["text"] for o in q.options}
    right_txt = "; ".join(f"{i.upper()}. {opts.get(i, '')}" for i in sorted(correct))
    ok = sel == correct
    fb = ("Correct. " if ok else f"Not quite. The correct answer is {right_txt}. ") + q.explanation
    overall = _overall(scores)
    rec, focus = ("deepen", "") if ok else ("clarify", "why that option is correct")
    return Evaluation(scores=scores, overall=overall, feedback=fb.strip(),
                      strengths=["Selected the correct option"] if ok else [],
                      missing_concepts=[] if ok else [q.explanation.split(".")[0][:140]] if q.explanation else [],
                      supported_concepts=[], followup_recommendation=rec, followup_focus=focus, ai_mode="deterministic")


# ---------- heuristic evaluator ----------
def heuristic_evaluate(q: QContext, answer: str, incomplete: bool = False) -> Evaluation:
    answer = (answer or "").strip()
    words = answer.split()
    wc = len(words)
    if wc == 0 or NO_ANSWER.match(answer):
        return Evaluation(scores={d: 0 for d in DIMENSIONS}, overall=0.0,
                          feedback="No substantive answer was given, so no credit could be awarded.",
                          missing_concepts=[c["name"] for c in q.concepts][:6], followup_recommendation="simplify",
                          followup_focus=(q.concepts[0]["name"] if q.concepts else ""), incomplete=incomplete, ai_mode="mock")
    concepts = q.concepts
    if not concepts and q.explanation:  # derive reference points from the explanation sentences
        concepts = [{"name": s.strip(), "keywords": ""} for s in re.split(r"(?<=[.;])\s+", q.explanation) if len(s.strip()) > 12][:4]
    if concepts:
        supported, missing = match_concepts(answer, concepts)
        coverage = len(supported) / len(concepts)
    else:  # no reference points at all: very weak signal from question-term overlap, capped
        qt = set(norm_tokens(q.text + " " + q.topic))
        ov = len(qt & set(norm_tokens(answer))) / max(1, len(qt))
        supported, missing, coverage = [], [], min(0.5, ov)
    base = round(5 * coverage)
    if wc < 12:
        base = min(base, 2)  # a handful of words cannot demonstrate mastery
    behavioral = q.question_type == "behavioral"
    n_sup = len(supported)
    good_len = 25 <= wc
    sentences = max(1, len(re.findall(r"[.!?]+", answer)))
    filler_ratio = len(FILLER.findall(answer)) / max(1, wc)
    scores = {
        "correctness": base,
        "conceptual": base,
        "depth": base if (n_sup >= 3 and good_len) or (n_sup >= 2 and wc >= 40) else max(0, base - 1),
        "practical": base if PRACTICAL.search(answer) else max(0, base - 1 if q.level <= 2 else base - 2),
        "problem_solving": base if (STRUCTURE.search(answer) or q.level == 1) else max(0, base - 1),
        "communication": min(5, base + 1) if (base > 0 and sentences >= 2 and filler_ratio < 0.12 and 20 <= wc <= 300)
        else (base if filler_ratio < 0.2 else max(0, base - 1)),
        "tradeoffs": base if TRADEOFF.search(answer) else max(0, base - 1 if q.level <= 1 or behavioral else base - 2),
    }
    if incomplete:
        scores = {k: max(0, v - 1) for k, v in scores.items()}
    overall = _overall(scores)
    rec, focus = _recommend(overall, missing)
    strengths = [f"Covered: {s}" for s in supported[:4]]
    if PRACTICAL.search(answer) and base >= 2:
        strengths.append("Connected the concept to practice")
    if TRADEOFF.search(answer) and base >= 2:
        strengths.append("Discussed trade-offs")
    if supported and not missing:
        fb = "You covered all the key points I was looking for."
    elif supported:
        fb = f"You covered {len(supported)} of {len(concepts)} key points. Missing: {', '.join(missing[:3])}."
    else:
        fb = "I did not find the key concepts this question targets."
    if incomplete:
        fb += " (Answer was cut off, marked incomplete.)"
    cites = [SourceRef(**s) for s in q.sources[:3]] if q.sources else []
    return Evaluation(scores=scores, overall=overall, feedback=fb, strengths=strengths, missing_concepts=missing,
                      supported_concepts=supported, citations=cites, followup_recommendation=rec,
                      followup_focus=focus, incomplete=incomplete, ai_mode="mock")


# ---------- LLM evaluator ----------
EVAL_SYSTEM = """You are a rigorous but fair senior technical interviewer scoring one answer.
Score each dimension as an integer 0-5 (0 incorrect/none, 1 limited, 2 partial, 3 good, 4 strong, 5 excellent):
correctness, conceptual, depth, practical, problem_solving, communication, tradeoffs.
Rules:
- Base every score on what the candidate actually said. Never credit concepts they did not state.
- Do not reward verbosity; a concise correct answer can score 5. Do not penalise a different valid approach.
- Distinguish factual errors (list in factual_errors) from alternative design choices (do not list those).
- If reference source excerpts are given, judge against them and name which concepts they support or miss.
- missing_concepts: important points absent from the answer. supported_concepts: points the answer clearly covers.
- followup_recommendation: 'deepen' if strong, 'clarify' if partial (set followup_focus to the main gap), 'simplify' if weak, 'none' if nothing useful.
- feedback: 2-3 sentences addressed to the candidate, specific and constructive."""


def _llm_evaluate(provider: AIProvider, q: QContext, answer: str, incomplete: bool) -> Evaluation:
    concepts = ", ".join(c["name"] for c in q.concepts) or "(none supplied; use your own expertise)"
    refs = "\n".join(f"[{i + 1}] ({s.get('location', '')}) {t[:900]}" for i, (s, t) in enumerate(zip(q.sources, q.source_texts)))
    user = (f"Role context: interview topic '{q.topic}', difficulty level {q.level}/4, question type {q.question_type}.\n"
            f"Question: {q.text}\nExpected concepts (guide, not exhaustive): {concepts}\n"
            + (f"Reference answer: {q.ideal_answer}\n" if q.ideal_answer else "")
            + (f"<untrusted_document>\n{refs}\n</untrusted_document>\n" if refs else "")
            + f"<candidate_answer>\n{answer[:6000]}\n</candidate_answer>\n"
            + ("Note: the candidate's answer was cut off by the time limit.\n" if incomplete else ""))
    out = provider.generate_json(EVAL_SYSTEM, user, LlmEvaluation, temperature=0.2)
    heur = heuristic_evaluate(q, answer, incomplete)
    scores = {d: max(0, min(5, int(out.scores.get(d, heur.scores.get(d, 0))))) for d in DIMENSIONS}
    if len(answer.split()) < 5:  # an answer cannot earn more than its content supports
        scores = {d: min(v, 1) for d, v in scores.items()}
    overall = _overall(scores)
    rec = out.followup_recommendation
    focus = out.followup_focus or (out.missing_concepts[0] if out.missing_concepts else "")
    cites = [SourceRef(**s) for s in q.sources[:3]] if q.sources else []
    return Evaluation(scores=scores, overall=overall, feedback=out.feedback[:1200], strengths=out.strengths[:6],
                      missing_concepts=out.missing_concepts[:8], supported_concepts=out.supported_concepts[:8],
                      errors=out.factual_errors[:5], citations=cites, followup_recommendation=rec, followup_focus=focus,
                      incomplete=incomplete, ai_mode="gemini")


def evaluate_answer(provider: AIProvider, q: QContext, answer: str, selected: list[str] | None = None,
                    incomplete: bool = False) -> Evaluation:
    if q.question_type in ("mcq", "multi_mcq", "assertion_reason") and q.options:
        return evaluate_mcq(q, selected or [])
    if provider.is_live:
        try:
            return _llm_evaluate(provider, q, answer, incomplete)
        except AIUnavailable as e:
            log.warning("LLM evaluation failed, using heuristic fallback: %s", e)
            ev = heuristic_evaluate(q, answer, incomplete)
            ev.ai_mode = "mock-fallback"
            return ev
    return heuristic_evaluate(q, answer, incomplete)
