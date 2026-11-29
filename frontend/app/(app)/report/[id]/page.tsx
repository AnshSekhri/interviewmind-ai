"use client";

import { Download, ExternalLink, FileJson, FileText } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, Notice, PageHeader, Progress, Spinner } from "@/components/ui";
import { ApiError, download, get } from "@/lib/api";
import type { Report } from "@/lib/types";
import { formatClock, prettyLevel, scoreTone } from "@/lib/utils";

const DIM_LABEL: Record<string, string> = { correctness: "Correctness", conceptual: "Conceptual", depth: "Depth", practical: "Practical", problem_solving: "Problem-solving", communication: "Communication", tradeoffs: "Trade-offs" };

export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);

  useEffect(() => {
    get<Report>(`/api/interviews/${id}/report`).then(setR).catch(setErr);
  }, [id]);

  const exp = (fmt: "pdf" | "md" | "json") => download(`/api/interviews/${id}/report/export?format=${fmt}`, `interview-report.${fmt}`).catch((e) => toast((e as Error).message, "error"));

  if (err) return <Notice tone="bad">{err.status === 409 ? <>This interview is not finished yet. <Link className="underline" href={`/interview/${id}`}>Return to the interview</Link>.</> : err.message}</Notice>;
  if (!r) return <Spinner />;

  const c = r.completion;
  const answered = r.questions.filter((q) => q.score != null);
  const topics = Object.entries(r.topic_scores).map(([topic, v]) => ({ topic, ...v })).sort((a, b) => b.score - a.score);
  const tone = scoreTone(c.questions_answered ? r.overall_score : null);

  return (
    <div className="animate-in space-y-6">
      <PageHeader
        title="Interview report"
        description={`${r.role} · ${prettyLevel(r.experience_level)} · ${new Date(r.generated_at).toLocaleDateString()}`}
        action={<div className="flex gap-2"><Button size="sm" onClick={() => exp("pdf")}><Download className="h-3.5 w-3.5" />PDF</Button><Button size="sm" onClick={() => exp("md")}><FileText className="h-3.5 w-3.5" />Markdown</Button><Button size="sm" onClick={() => exp("json")}><FileJson className="h-3.5 w-3.5" />JSON</Button></div>}
      />
      {r.is_sample && <Notice tone="accent">Sample report. Scripted answers were run through the real interview engine in Mock AI mode, so you can explore a finished report.</Notice>}
      <Notice tone={r.ai.live_evaluation ? "neutral" : "warn"}><strong>AI mode:</strong> {r.ai.note}</Notice>

      <div className="grid gap-4 md:grid-cols-4">
        <Card className="p-5 md:col-span-1">
          <div className="text-[13px] text-muted">Overall score</div>
          <div className="mt-1 flex items-baseline gap-1"><span className="text-5xl font-semibold tracking-tight">{c.questions_answered ? r.overall_score.toFixed(0) : "—"}</span><span className="text-muted">/ 100</span></div>
          <Badge tone={tone} className="mt-2">{r.overall_label}</Badge>
        </Card>
        {[["Status", `${prettyLevel(c.status.toLowerCase())}${c.reason === "time_up" ? " · time up" : c.reason === "ended_early" ? " · ended early" : ""}`], ["Questions answered", `${c.questions_answered} of ${c.questions_asked} asked${c.questions_skipped ? ` · ${c.questions_skipped} skipped` : ""}`], ["Duration used", `${formatClock(c.duration_used_seconds)} of ${formatClock(c.configured_duration_seconds)}`]].map(([l, v]) => (
          <Card key={l} className="p-5"><div className="text-[13px] text-muted">{l}</div><div className="mt-1.5 text-lg font-semibold leading-snug">{v}</div>{l === "Questions answered" && c.incomplete_answers > 0 && <div className="mt-1 text-xs text-warn">{c.incomplete_answers} cut off by time</div>}</Card>
        ))}
      </div>

      <Card><CardHeader title="Summary" /><p className="p-5 text-[14px]">{r.summary}</p></Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Skill breakdown" description="Average rubric score per dimension (0–100)." />
          <div className="space-y-4 p-5">
            {Object.entries({ ...r.skills, ...r.extra_dimensions }).map(([k, s]) => (
              <div key={k}>
                <div className="mb-1 flex justify-between text-[13px]"><span>{s.label}</span><span className="font-medium">{s.score == null ? "n/a" : s.score.toFixed(0)}</span></div>
                <Progress value={s.score ?? 0} label={s.label} />
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Topic performance" description="Only topics you were actually asked about." />
          {topics.length === 0 ? <p className="p-5 text-sm text-muted">No answered questions, so there is nothing to score.</p> : (
            <>
              <div className="h-56 px-3 pt-3" role="img" aria-label="Bar chart of score by topic">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={topics} layout="vertical" margin={{ left: 10, right: 16 }}>
                    <CartesianGrid horizontal={false} stroke="#e6e8ec" />
                    <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 12 }} />
                    <YAxis type="category" dataKey="topic" width={140} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(v) => [`${Number(v).toFixed(0)} / 100`, "Score"]} />
                    <Bar dataKey="score" radius={[0, 4, 4, 0]}>{topics.map((t) => <Cell key={t.topic} fill={t.score >= 70 ? "#0f7b4f" : t.score >= 45 ? "#c47f10" : "#b42318"} />)}</Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ul className="divide-y divide-line border-t border-line">{topics.map((t) => <li key={t.topic} className="flex items-center justify-between px-5 py-2 text-[13px]"><span>{t.topic} <span className="text-subtle">({t.questions})</span></span><Badge tone={scoreTone(t.score)}>{t.label}</Badge></li>)}</ul>
            </>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Improvement plan" />
          <ol className="list-decimal space-y-2.5 p-5 pl-9 text-[13.5px]">{r.improvement_plan.map((p, i) => <li key={i}>{p}</li>)}</ol>
        </Card>
        <Card>
          <CardHeader title="Strengths and gaps" description="Concepts most often covered and most often missed." />
          <div className="grid gap-4 p-5 sm:grid-cols-2 text-[13px]">
            <div><div className="mb-1.5 font-medium text-good">Covered</div>{r.strengths.length ? <ul className="space-y-1">{r.strengths.map((s) => <li key={s}>• {s.slice(0, 110)}</li>)}</ul> : <p className="text-muted">None recorded.</p>}</div>
            <div><div className="mb-1.5 font-medium text-bad">Missed</div>{r.gaps.length ? <ul className="space-y-1">{r.gaps.map((s) => <li key={s}>• {s.slice(0, 110)}</li>)}</ul> : <p className="text-muted">None recorded.</p>}</div>
          </div>
          {r.difficulty_progression.length > 0 && <div className="border-t border-line p-5 text-xs text-muted"><div className="mb-1 text-[13px] font-medium text-ink">Difficulty progression (final: {r.final_level})</div>{r.difficulty_progression.map((d, i) => <p key={i}>• {d.reason}</p>)}</div>}
        </Card>
      </div>

      <Card>
        <CardHeader title="Question-by-question feedback" description={`${answered.length} answered · ${r.questions.length - answered.length} skipped or unanswered`} />
        <div className="divide-y divide-line">
          {r.questions.map((q) => (
            <details key={q.seq} className="group px-5 py-4" open={r.questions.length <= 3}>
              <summary className="flex cursor-pointer list-none items-start justify-between gap-3">
                <div>
                  <div className="text-[14px] font-medium">Q{q.seq}. {q.kind === "followup" && <span className="text-warn">↳ </span>}{q.question}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5"><Badge tone="accent">{q.topic}</Badge><Badge>{q.difficulty_label}</Badge><Badge>{q.question_type.replace("_", " ")}</Badge>{q.incomplete && <Badge tone="warn">Cut off</Badge>}</div>
                </div>
                {q.score != null ? <Badge tone={scoreTone(q.score)} className="shrink-0">{q.score.toFixed(0)}</Badge> : <Badge className="shrink-0">Skipped</Badge>}
              </summary>
              {q.score != null && (
                <div className="mt-4 space-y-3 text-[13px]">
                  {q.options.length > 0 && <div className="rounded-lg border border-line p-3">{q.options.map((o) => <div key={o.id} className={q.correct_ids.includes(o.id) ? "font-medium text-good" : "text-muted"}>{o.id.toUpperCase()}. {o.text}{q.correct_ids.includes(o.id) ? " ✓" : ""}</div>)}</div>}
                  <div><div className="text-xs font-medium uppercase tracking-wide text-subtle">Your answer</div><p className="mt-1 whitespace-pre-wrap">{q.answer || "(no text)"}</p></div>
                  <div><div className="text-xs font-medium uppercase tracking-wide text-subtle">Evaluation</div><p className="mt-1">{q.feedback}</p></div>
                  <div className="flex flex-wrap gap-1.5">{Object.entries(q.scores).map(([d, v]) => <span key={d} className="rounded-md border border-line px-2 py-0.5 text-xs text-muted">{DIM_LABEL[d] ?? d} <strong className="text-ink">{v}/5</strong></span>)}</div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {q.strengths.length > 0 && <div><div className="mb-1 text-xs font-medium text-good">Strong points</div><ul className="space-y-0.5">{q.strengths.map((s) => <li key={s}>• {s}</li>)}</ul></div>}
                    {q.missing_concepts.length > 0 && <div><div className="mb-1 text-xs font-medium text-bad">Missing concepts</div><ul className="space-y-0.5">{q.missing_concepts.map((s) => <li key={s}>• {s}</li>)}</ul></div>}
                  </div>
                  {q.ideal_answer && <div className="rounded-lg bg-bg p-3"><div className="mb-1 text-xs font-medium text-subtle">Suggested ideal answer</div>{q.ideal_answer}</div>}
                  {q.citations.length > 0 && <p className="text-xs text-subtle">Sources: {Array.from(new Set(q.citations.map((s) => s.location || s.document_name))).join(" · ")}</p>}
                  {q.resources.length > 0 && <div className="flex flex-wrap gap-3 text-xs">{q.resources.map((x) => x.url ? <a key={x.title} href={x.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">{x.title}<ExternalLink className="h-3 w-3" /></a> : <span key={x.title} className="text-muted">{x.title}</span>)}</div>}
                  <p className="text-[11px] text-subtle">{q.ai_mode === "gemini" ? "Scored by a live language model." : q.ai_mode === "deterministic" ? "Exact scoring of the selected option." : "Mock AI mode: deterministic rubric scoring."}</p>
                </div>
              )}
            </details>
          ))}
        </div>
      </Card>
      <div className="flex gap-3"><Link href="/interview/new"><Button variant="primary">Start another interview</Button></Link><Link href="/history"><Button>History</Button></Link></div>
    </div>
  );
}
