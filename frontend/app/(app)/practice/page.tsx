"use client";

import { CheckCircle2, XCircle } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, Field, Notice, PageHeader, Select } from "@/components/ui";
import { get, post } from "@/lib/api";
import type { Option } from "@/lib/types";
import { cn } from "@/lib/utils";

type Q = { id: string; text: string; topic: string; difficulty: number; multi: boolean; options: Option[] };
type Graded = { results: { id: string; correct: boolean; selected: string[]; correct_ids: string[]; explanation: string }[]; score: number | null; correct: number; total: number; by_topic: Record<string, { correct: number; total: number }> };

export default function Practice() {
  const toast = useToast();
  const [qs, setQs] = useState<Q[] | null>(null);
  const [topics, setTopics] = useState<string[]>([]);
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState(8);
  const [ans, setAns] = useState<Record<string, string[]>>({});
  const [graded, setGraded] = useState<Graded | null>(null);

  async function start() {
    try {
      const r = await get<{ questions: Q[]; available_topics: string[] }>(`/api/practice/mcq?count=${count}&topics=${encodeURIComponent(topic)}&seed=${Date.now() % 100000}`);
      setQs(r.questions);
      setTopics(r.available_topics);
      setAns({});
      setGraded(null);
    } catch (e) { toast((e as Error).message, "error"); }
  }
  async function submit() {
    try { setGraded(await post<Graded>("/api/practice/mcq/grade", { answers: ans })); } catch (e) { toast((e as Error).message, "error"); }
  }
  const byId = Object.fromEntries((graded?.results ?? []).map((r) => [r.id, r]));

  return (
    <div className="animate-in">
      <PageHeader title="MCQ practice" description="Work through a question set at your own pace. Correct answers and explanations are revealed after you submit." />
      {!qs && (
        <Card className="max-w-xl p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Topic" htmlFor="pt"><Select id="pt" value={topic} onChange={(e) => setTopic(e.target.value)} onFocus={() => topics.length || get<{ available_topics: string[] }>("/api/practice/mcq?count=1").then((r) => setTopics(r.available_topics)).catch(() => {})}><option value="">All topics</option>{topics.map((t) => <option key={t}>{t}</option>)}</Select></Field>
            <Field label="Questions" htmlFor="pc"><Select id="pc" value={count} onChange={(e) => setCount(Number(e.target.value))}>{[5, 8, 12, 20].map((n) => <option key={n}>{n}</option>)}</Select></Field>
          </div>
          <Button variant="primary" className="mt-5" onClick={start}>Start practice set</Button>
        </Card>
      )}
      {qs && (
        <div className="space-y-4">
          {graded && (
            <Card className="p-5"><div className="text-sm text-muted">Score</div><div className="text-3xl font-semibold">{graded.correct} / {graded.total} <span className="text-lg text-muted">({graded.score?.toFixed(0)}%)</span></div>
              <div className="mt-2 flex flex-wrap gap-2">{Object.entries(graded.by_topic).map(([t, v]) => <Badge key={t} tone={v.correct === v.total ? "good" : "warn"}>{t}: {v.correct}/{v.total}</Badge>)}</div></Card>
          )}
          {qs.map((q, i) => {
            const r = byId[q.id];
            return (
              <Card key={q.id} className="p-5">
                <div className="mb-2 flex items-center gap-2"><Badge tone="accent">{q.topic}</Badge><Badge>Level {q.difficulty}</Badge>{q.multi && <Badge>Select all that apply</Badge>}</div>
                <p className="text-[14.5px] font-medium">{i + 1}. {q.text}</p>
                <fieldset className="mt-3 space-y-2" disabled={!!graded}>
                  <legend className="sr-only">Options</legend>
                  {q.options.map((o) => {
                    const on = (ans[q.id] ?? []).includes(o.id);
                    const isRight = r?.correct_ids.includes(o.id);
                    return (
                      <label key={o.id} className={cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-[13.5px]", r ? (isRight ? "border-green-300 bg-green-50" : on ? "border-red-200 bg-red-50" : "border-line") : on ? "border-accent bg-accent-soft" : "border-line-strong hover:border-accent/50")}>
                        <input type={q.multi ? "checkbox" : "radio"} name={q.id} checked={on} onChange={() => setAns((p) => ({ ...p, [q.id]: q.multi ? (on ? (p[q.id] ?? []).filter((x) => x !== o.id) : [...(p[q.id] ?? []), o.id]) : [o.id] }))} className="mt-1 accent-[#4338ca]" />
                        <span><span className="mr-2 font-mono text-xs font-semibold text-accent">{o.id.toUpperCase()}</span>{o.text}</span>
                      </label>
                    );
                  })}
                </fieldset>
                {r && <div className="mt-3 flex items-start gap-2 text-[13px]">{r.correct ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-good" /> : <XCircle className="mt-0.5 h-4 w-4 text-bad" />}<span><strong>{r.correct ? "Correct." : `Correct answer: ${r.correct_ids.map((x) => x.toUpperCase()).join(", ")}.`}</strong> {r.explanation}</span></div>}
              </Card>
            );
          })}
          <div className="flex gap-3">
            {!graded ? <Button variant="primary" size="lg" onClick={submit} disabled={Object.keys(ans).length === 0}>Submit answers</Button> : <Button variant="primary" onClick={() => setQs(null)}>New set</Button>}
            {!graded && Object.keys(ans).length < qs.length && <Notice className="self-center">{qs.length - Object.keys(ans).length} unanswered and will be left out of the score.</Notice>}
          </div>
        </div>
      )}
    </div>
  );
}
