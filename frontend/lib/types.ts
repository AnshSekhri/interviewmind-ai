export type Option = { id: string; text: string };

export type SourceLite = { document_name?: string; section?: string; page?: number | null; location?: string };

export type PublicQuestion = {
  id: string;
  seq: number;
  kind: "root" | "followup";
  parent_question_id: string | null;
  text: string;
  topic: string;
  difficulty: number;
  difficulty_label: string;
  question_type: string;
  status: string;
  ai_mode: string;
  options: Option[];
  multi: boolean;
  sources: SourceLite[];
  correct_ids?: string[];
  explanation?: string;
};

export type EvalBrief = {
  overall: number | null;
  scores: Record<string, number> | null;
  feedback: string | null;
  strengths: string[];
  missing_concepts: string[];
  ai_mode: string | null;
};

export type HistoryItem = {
  question: PublicQuestion;
  answer: { transcript: string; input_mode: string; incomplete: boolean; duration: number } | null;
  evaluation: EvalBrief | null;
};

export type TimerSnapshot = {
  duration_seconds: number;
  elapsed_seconds: number;
  remaining_seconds: number;
  paused: boolean;
  running: boolean;
  warnings_reached: number[];
  server_time: string;
  question_elapsed_seconds?: number;
};

export type AiStatus = { mode: "gemini" | "mock"; model: string; label: string; session_mode?: string };

export type InterviewConfig = {
  role: string;
  job_description: string;
  experience_level: string;
  duration_minutes: number;
  format: string;
  difficulty: string;
  topics: string[];
  knowledge_scope: string;
  collection_ids: string[];
  mode: "voice" | "text";
  language: string;
  silence_seconds: number;
  auto_endpoint: boolean;
};

export type SessionView = {
  id: string;
  status: string;
  role: string;
  experience_level: string;
  config: InterviewConfig;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  is_sample: boolean;
  ai: AiStatus;
  timer: TimerSnapshot;
  progress: {
    roots_asked: number;
    planned_roots: number;
    questions_asked: number;
    questions_answered: number;
    phase: string;
    topics_covered: string[];
    followup_depth: number;
  };
  difficulty: { level: number; label: string; log: { at_question: number; from: number; to: number; reason: string }[]; setting: string };
  time_allocation: Record<string, number>;
  intro: string;
  closing: string;
  notices: string[];
  completion_reason: string | null;
  current_question: PublicQuestion | null;
  history: HistoryItem[];
};

export type AnswerResult = {
  result: {
    evaluation: {
      overall: number;
      feedback: string;
      scores: Record<string, number>;
      strengths: string[];
      missing_concepts: string[];
      incomplete: boolean;
      ai_mode: string;
    };
    level_change: { reason: string } | null;
    completed: boolean;
    completion_reason?: string;
    followup: { kind: string; reason: string } | null;
  };
  session: SessionView;
};

export type Summary = {
  id: string;
  role: string;
  experience_level: string;
  status: string;
  created_at: string;
  completed_at: string | null;
  duration_seconds: number;
  elapsed_seconds: number;
  score: number | null;
  topics: string[];
  questions_answered: number;
  questions_asked: number;
  completion_reason: string | null;
  format: string;
  mode: string;
  is_sample: boolean;
  ai_mode: string;
};

export type Dashboard = {
  totals: { interviews: number; completed: number; average_score: number | null };
  recent: Summary[];
  topic_performance: { topic: string; score: number; label: string; questions: number }[];
  collections: number;
};

export type Collection = {
  id: string;
  name: string;
  description: string;
  topic: string;
  is_sample: boolean;
  document_count: number;
  chunk_count: number;
  ready_documents: number;
  created_at: string;
};

export type DocumentRow = {
  id: string;
  collection_id: string;
  filename: string;
  file_type: string;
  source_type: string;
  source_url: string | null;
  status: "queued" | "processing" | "ready" | "failed";
  error: string | null;
  size_bytes: number;
  page_count: number;
  chunk_count: number;
  embedding_model: string | null;
  created_at: string;
};

export type Chunk = {
  id: string;
  index: number;
  text: string;
  metadata: { section?: string; page?: number | null; location?: string; suspicious?: boolean; char_count?: number };
  embedding_model: string | null;
};

export type RetrievedChunk = {
  chunk_id: string;
  document_id: string;
  document_name: string;
  section: string;
  page: number | null;
  location: string;
  score: number;
  semantic: number;
  keyword: number;
  text: string;
  suspicious: boolean;
};

export type BankQuestion = {
  id: string;
  question_text: string;
  topic: string;
  difficulty: number;
  question_type: string;
  source_document: string;
  source_section: string;
  sources: { document_name?: string; section?: string; location?: string; snippet?: string }[];
  expected_concepts: string[];
  evaluation_rubric: { criterion: string; weight: number }[];
  options: Option[];
  correct_ids: string[];
  explanation: string;
  origin: string;
  builtin: boolean;
  created_at: string | null;
  ai_mode?: string;
};

export type ReportQuestion = {
  seq: number;
  kind: string;
  question: string;
  topic: string;
  difficulty_label: string;
  question_type: string;
  answer: string;
  incomplete: boolean;
  skipped: boolean;
  score: number | null;
  scores: Record<string, number>;
  feedback: string;
  strengths: string[];
  missing_concepts: string[];
  supported_concepts: string[];
  citations: { location?: string; document_name?: string }[];
  ideal_answer: string;
  resources: { title: string; url: string }[];
  options: Option[];
  correct_ids: string[];
  ai_mode: string;
};

export type Report = {
  session_id: string;
  generated_at: string;
  role: string;
  experience_level: string;
  format: string;
  is_sample: boolean;
  completion: {
    status: string;
    reason: string;
    planned_questions: number;
    questions_asked: number;
    questions_answered: number;
    questions_skipped: number;
    incomplete_answers: number;
    configured_duration_seconds: number;
    duration_used_seconds: number;
  };
  overall_score: number;
  overall_label: string;
  skills: Record<string, { label: string; score: number | null; samples: number }>;
  extra_dimensions: Record<string, { label: string; score: number | null; samples: number }>;
  topic_scores: Record<string, { score: number; label: string; questions: number }>;
  summary: string;
  strengths: string[];
  gaps: string[];
  improvement_plan: string[];
  difficulty_progression: { at_question: number; from: number; to: number; reason: string }[];
  final_level: string;
  questions: ReportQuestion[];
  ai: { modes: string[]; live_evaluation: boolean; partially_live: boolean; narrative_by: string; note: string };
};
