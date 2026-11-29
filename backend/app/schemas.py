"""Pydantic schemas: API contracts and the structured-output contracts used with the LLM."""
from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class ExperienceLevel(str, Enum):
    beginner = "beginner"
    junior = "junior"
    mid_level = "mid_level"
    senior = "senior"
    expert = "expert"


class InterviewFormat(str, Enum):
    technical = "technical"
    ai_ml = "ai_ml"
    system_design = "system_design"
    coding = "coding"
    mcq = "mcq"
    behavioral = "behavioral"
    mixed = "mixed"
    documentation = "documentation"


class Difficulty(str, Enum):
    easy = "easy"
    medium = "medium"
    hard = "hard"
    adaptive = "adaptive"


class KnowledgeScope(str, Enum):
    strict = "strict"
    kb_plus_general = "kb_plus_general"
    general = "general"


QuestionType = Literal["conceptual", "mcq", "multi_mcq", "scenario", "coding", "system_design",
                       "behavioral", "assertion_reason", "short_answer", "documentation"]

DIMENSIONS = ["correctness", "conceptual", "depth", "practical", "problem_solving", "communication", "tradeoffs"]
DIMENSION_LABELS = {
    "correctness": "Technical correctness", "conceptual": "Conceptual understanding",
    "depth": "Depth of explanation", "practical": "Practical application",
    "problem_solving": "Problem-solving approach", "communication": "Communication clarity",
    "tradeoffs": "Trade-off awareness",
}
# Correctness counts double in the overall score.
DIMENSION_WEIGHTS = {"correctness": 2.0, "conceptual": 1.5, "depth": 1.0, "practical": 1.0,
                     "problem_solving": 1.0, "communication": 0.75, "tradeoffs": 0.75}


# ---------- interview configuration ----------
class InterviewConfig(BaseModel):
    role: str = Field("AI Engineer", min_length=2, max_length=120)
    job_description: str = Field("", max_length=6000)
    experience_level: ExperienceLevel = ExperienceLevel.mid_level
    duration_minutes: int = Field(15, ge=3, le=180)
    format: InterviewFormat = InterviewFormat.mixed
    difficulty: Difficulty = Difficulty.adaptive
    topics: list[str] = Field(default_factory=list, max_length=30)
    knowledge_scope: KnowledgeScope = KnowledgeScope.general
    collection_ids: list[str] = Field(default_factory=list, max_length=20)
    mode: Literal["voice", "text"] = "text"
    language: str = Field("en-US", max_length=12)
    silence_seconds: float = Field(2.0, ge=1.0, le=5.0)
    auto_endpoint: bool = True

    @field_validator("topics")
    @classmethod
    def _clean_topics(cls, v: list[str]) -> list[str]:
        out, seen = [], set()
        for t in v:
            t = t.strip()[:80]
            if t and t.lower() not in seen:
                seen.add(t.lower())
                out.append(t)
        return out


class AnswerSubmit(BaseModel):
    question_id: str
    transcript: str = Field("", max_length=12000)
    selected_option_ids: list[str] = Field(default_factory=list, max_length=10)
    input_mode: Literal["text", "voice", "option"] = "text"
    incomplete: bool = False


# ---------- questions ----------
class SourceRef(BaseModel):
    document_id: str = ""
    document_name: str = ""
    page: int | None = None
    section: str = ""
    chunk_id: str = ""
    location: str = ""
    snippet: str = ""
    score: float | None = None


class RubricItem(BaseModel):
    criterion: str
    weight: float = 1.0


class McqOption(BaseModel):
    id: str
    text: str


class GeneratedQuestion(BaseModel):
    """Contract for the question generator (also used as the LLM structured-output schema)."""
    text: str = Field(min_length=8, max_length=1200)
    topic: str
    difficulty: int = Field(2, ge=1, le=4)
    question_type: QuestionType = "conceptual"
    expected_concepts: list[str] = Field(default_factory=list, max_length=12)
    rubric: list[RubricItem] = Field(default_factory=list, max_length=10)
    ideal_answer: str = ""
    options: list[McqOption] = Field(default_factory=list, max_length=8)
    correct_option_ids: list[str] = Field(default_factory=list, max_length=8)
    explanation: str = ""
    deepen_prompt: str = ""
    sources: list[SourceRef] = Field(default_factory=list)
    bank_id: str | None = None
    insufficient_context: bool = False


class QuestionGenerateRequest(BaseModel):
    collection_ids: list[str] = Field(min_length=1, max_length=20)
    topic: str = Field("", max_length=120)
    count: int = Field(3, ge=1, le=10)
    difficulty: int = Field(2, ge=1, le=4)
    question_type: QuestionType = "conceptual"


class SavedQuestionIn(BaseModel):
    question_text: str = Field(min_length=8, max_length=1500)
    topic: str = Field("", max_length=120)
    difficulty: int = Field(2, ge=1, le=4)
    question_type: QuestionType = "conceptual"
    source_document: str = Field("", max_length=300)
    source_section: str = Field("", max_length=300)
    sources: list[SourceRef] = Field(default_factory=list)
    expected_concepts: list[str] = Field(default_factory=list, max_length=15)
    evaluation_rubric: list[RubricItem] = Field(default_factory=list, max_length=10)
    options: list[McqOption] = Field(default_factory=list, max_length=8)
    correct_ids: list[str] = Field(default_factory=list, max_length=8)
    explanation: str = Field("", max_length=3000)
    origin: Literal["manual", "ai"] = "manual"


# ---------- evaluation ----------
class Evaluation(BaseModel):
    """Structured evaluation (also the LLM structured-output schema)."""
    scores: dict[str, int] = Field(default_factory=dict)  # dimension -> 0..5
    overall: float = 0.0  # 0..100 (computed server-side from scores)
    feedback: str = ""
    strengths: list[str] = Field(default_factory=list)
    missing_concepts: list[str] = Field(default_factory=list)
    supported_concepts: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)  # factual errors (vs. alternative choices)
    citations: list[SourceRef] = Field(default_factory=list)
    followup_recommendation: Literal["none", "clarify", "deepen", "simplify"] = "none"
    followup_focus: str = ""
    incomplete: bool = False
    ai_mode: str = "mock"

    @field_validator("scores")
    @classmethod
    def _clamp(cls, v: dict[str, int]) -> dict[str, int]:
        return {k: max(0, min(5, int(x))) for k, x in v.items() if k in DIMENSIONS}


class LlmEvaluation(BaseModel):
    """What we ask the LLM to return; converted into Evaluation after validation."""
    scores: dict[str, int]
    feedback: str
    strengths: list[str] = Field(default_factory=list)
    missing_concepts: list[str] = Field(default_factory=list)
    supported_concepts: list[str] = Field(default_factory=list)
    factual_errors: list[str] = Field(default_factory=list)
    followup_recommendation: Literal["none", "clarify", "deepen", "simplify"] = "none"
    followup_focus: str = ""


class LlmFollowUp(BaseModel):
    text: str = Field(min_length=8, max_length=600)


class LlmQuestionSet(BaseModel):
    questions: list[GeneratedQuestion]


# ---------- knowledge ----------
class CollectionIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = Field("", max_length=1000)
    topic: str = Field("", max_length=120)


class NoteIn(BaseModel):
    collection_id: str
    title: str = Field(min_length=1, max_length=200)
    text: str = Field(min_length=20, max_length=200_000)


class UrlIn(BaseModel):
    collection_id: str
    url: str = Field(max_length=1000)


class RetrieveRequest(BaseModel):
    query: str = Field(min_length=2, max_length=1000)
    collection_ids: list[str] = Field(min_length=1, max_length=20)
    top_k: int = Field(5, ge=1, le=20)
    threshold: float | None = Field(None, ge=0.0, le=1.0)
    mode: Literal["semantic", "keyword", "hybrid"] = "hybrid"
    document_ids: list[str] = Field(default_factory=list, max_length=50)
