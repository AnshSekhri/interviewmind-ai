"""Interview planner: turns a configuration into a time-aware plan of question slots.

Time is allocated across phases that adapt to the configured duration, e.g. for 30 minutes:
introduction ~2 min, core ~12, advanced ~8, practical scenario ~5, wrap-up ~3.
"""
from __future__ import annotations

from ..schemas import InterviewConfig, InterviewFormat, KnowledgeScope
from .bank import (ROLE_DEFAULT_TOPICS, T_API, T_BE, T_DB, T_DIST, T_DSA, T_PY, T_SD, canonical_topic)
from .state import PlanSlot

AVG_SECONDS = {"conceptual": 150, "mcq": 60, "multi_mcq": 75, "assertion_reason": 75, "scenario": 240, "coding": 300,
               "system_design": 360, "behavioral": 180, "documentation": 150, "short_answer": 120}

FORMAT_TYPES: dict[InterviewFormat, list[str]] = {
    InterviewFormat.technical: ["conceptual", "conceptual", "scenario"],
    InterviewFormat.ai_ml: ["conceptual", "conceptual", "scenario", "mcq"],
    InterviewFormat.system_design: ["system_design", "scenario", "conceptual"],
    InterviewFormat.coding: ["coding", "coding", "conceptual"],
    InterviewFormat.mcq: ["mcq"],
    InterviewFormat.behavioral: ["behavioral"],
    InterviewFormat.mixed: ["conceptual", "mcq", "conceptual", "scenario", "coding", "behavioral"],
    InterviewFormat.documentation: ["documentation"],
}
FORMAT_TOPICS: dict[InterviewFormat, list[str]] = {
    InterviewFormat.system_design: [T_SD, T_DIST, T_BE, T_DB],
    InterviewFormat.coding: [T_DSA, T_PY],
    InterviewFormat.behavioral: ["Behavioral"],
}
AI_ROLES = {"AI Engineer", "Machine Learning Engineer", "Data Scientist"}


def uses_knowledge_base(cfg: InterviewConfig) -> bool:
    return bool(cfg.collection_ids) and (cfg.knowledge_scope != KnowledgeScope.general or cfg.format == InterviewFormat.documentation)


def resolve_topics(cfg: InterviewConfig) -> list[str]:
    topics = [canonical_topic(t) for t in cfg.topics]
    if topics:
        return topics
    if uses_knowledge_base(cfg):
        return []  # walk the knowledge base section by section
    if cfg.format in FORMAT_TOPICS:
        return FORMAT_TOPICS[cfg.format]
    return ROLE_DEFAULT_TOPICS.get(cfg.role, [T_PY, T_API, T_DB, T_DSA] if cfg.role not in AI_ROLES else ROLE_DEFAULT_TOPICS["AI Engineer"])


def time_allocation(duration_s: int) -> dict[str, int]:
    intro = min(120, max(30, round(duration_s * 0.07)))
    wrap = min(180, max(30, round(duration_s * 0.08)))
    body = duration_s - intro - wrap
    core, adv = round(body * 0.5), round(body * 0.33)
    return {"introduction": intro, "core": core, "advanced": adv, "practical": body - core - adv, "wrap_up": wrap}


def build_plan(cfg: InterviewConfig) -> tuple[list[PlanSlot], dict[str, int]]:
    duration_s = cfg.duration_minutes * 60
    alloc = time_allocation(duration_s)
    topics = resolve_topics(cfg)
    kb = uses_knowledge_base(cfg)
    types = FORMAT_TYPES[cfg.format]
    if cfg.format == InterviewFormat.mixed and duration_s < 20 * 60:  # short mixed interviews skip the long types
        types = ["conceptual", "mcq", "conceptual", "scenario"]
    if cfg.format == InterviewFormat.mixed and cfg.role not in AI_ROLES and not kb:
        types = [t for t in types if t != "mcq"] + ["mcq"]
    body_s = alloc["core"] + alloc["advanced"] + alloc["practical"]
    avg = sum(AVG_SECONDS[t] for t in types) / len(types)
    n = max(3, min(25, round(body_s / avg)))
    slots: list[PlanSlot] = []
    for i in range(n):
        qtype = types[i % len(types)]
        topic = topics[i % len(topics)] if topics else "Knowledge base"
        # keep topic-type combinations varied: rotate type offset every full topic cycle
        if topics and len(types) > 1 and len(topics) % len(types) == 0:
            qtype = types[(i + i // len(topics)) % len(types)]
        phase = "core" if i < n * 0.55 else ("advanced" if i < n * 0.88 or n < 5 else "practical")
        if i == n - 1 and n >= 5 and cfg.format in (InterviewFormat.mixed, InterviewFormat.technical, InterviewFormat.ai_ml):
            qtype, phase = "scenario", "practical"
        if kb and qtype in ("coding", "system_design", "behavioral"):
            qtype = "documentation" if cfg.format == InterviewFormat.documentation else "conceptual"
        slots.append(PlanSlot(topic=topic, question_type=qtype, phase=phase))
    return slots, alloc


def intro_text(cfg: InterviewConfig, n_slots: int) -> str:
    kb = " I'll base many questions on the knowledge sources you selected." if uses_knowledge_base(cfg) else ""
    return (f"Hello, and welcome. I'm your interviewer for the {cfg.role} interview. We have about {cfg.duration_minutes} minutes. "
            f"I'll ask one question at a time, and sometimes a follow-up based on what you say.{kb} "
            f"Take your time, think out loud, and say so if you need to restart an answer. Let's begin.")


def closing_text(reason: str) -> str:
    if reason == "time_up":
        return "That's our time. Thank you, I'm generating your evaluation report now."
    if reason == "no_content":
        return "I've covered everything the selected material supports. Thank you, I'm generating your report now."
    return "That wraps up the interview. Thank you for your time. I'm generating your evaluation report now."
