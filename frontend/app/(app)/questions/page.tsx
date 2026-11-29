"use client";

import { BookOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, EmptyState, Field, Input, Notice, PageHeader, Select, Spinner, Textarea } from "@/components/ui";
import { del, get, post, put } from "@/lib/api";
import type { BankQuestion } from "@/lib/types";

const TYPES = ["conceptual", "mcq", "multi_mcq", "assertion_reason", "scenario", "coding", "system_design", "behavioral", "documentation", "short_answer"];
type Draft = { id?: string; question_text: string; topic: string; difficulty: number; question_type: string; source_document: string; source_section: string; expected: string; options: string; correct: string; explanation: string };
const blank: Draft = { question_text: "", topic: "", difficulty: 2, question_type: "conceptual", source_document: "", source_section: "", expected: "", options: "", correct: "", explanation: "" };

export default function QuestionBank() {
  const toast = useToast();
  const [rows, setRows] = useState<BankQuestion[] | null>(null);
  const [topics, setTopics] = useState<string[]>([]);
  const [f, setF] = useState({ q: "", topic: "", difficulty: "", type: "", source: "all" });
  const [edit, setEdit] = useState<Draft | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ source: f.source });
    if (f.q) p.set("q", f.q);
    if (f.topic) p.set("topic", f.topic);
    if (f.difficulty) p.set("difficulty", f.difficulty);
    if (f.type) p.set("question_type", f.type);
    const r = await get<{ questions: BankQuestion[]; topics: string[] }>(`/api/questions?${p}`);
    setRows(r.questions);
    setTopics((t) => (t.length ? t : r.topics));
  }, [f]);

  useEffect(() => {
    const t = setTimeout(() => load().catch((e) => toast(e.message, "error")), 200);
    return () => clearTimeout(t);
  }, [load, toast]);

  function toDraft(q: BankQuestion, copy = false): Draft {
    return { id: copy ? undefined : q.id, question_text: q.question_text, topic: q.topic, difficulty: q.difficulty, question_type: q.question_type, source_document: copy ? "" : q.source_document, source_section: q.source_section,
      expected: q.expected_concepts.join("\n"), options: q.options.map((o) => o.text).join("\n"), correct: q.correct_ids.join(","), explanation: q.explanation };
  }

  async function save() {
    if (!edit) return;
    const opts = edit.options.split("\n").map((s) => s.trim()).filter(Boolean).map((text, i) => ({ id: String.fromCharCode(97 + i), text }));
    const body = {
      question_text: edit.question_text.trim(), topic: edit.topic.trim(), difficulty: edit.difficulty, question_type: edit.question_type,
      source_document: edit.source_document, source_section: edit.source_section, sources: [],
      expected_concepts: edit.expected.split("\n").map((s) => s.trim()).filter(Boolean),
      evaluation_rubric: edit.expected.split("\n").map((s) => s.trim()).filter(Boolean).map((c) => ({ criterion: `Explains: ${c}`, weight: 1 })),
      options: opts, correct_ids: edit.correct.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean), explanation: edit.explanation, origin: "manual",
    };
    try {
      if (edit.id) await put(`/api/questions/${edit.id}`, body);
      else await post("/api/questions", body);
      setEdit(null);
      await load();
      toast("Question saved.", "success");
    } catch (e) { toast((e as Error).message, "error"); }
  }

  async function remove(q: BankQuestion) {
    if (!window.confirm("Delete this question?")) return;
    await del(`/api/questions/${q.id}`).catch((e) => toast(e.message, "error"));
    await load();
  }

  const isMcq = edit && ["mcq", "multi_mcq", "assertion_reason"].includes(edit.question_type);

  return (
    <div className="animate-in">
      <PageHeader title="Question bank" description="Curated questions plus the ones you generate from documents or write yourself. Edit or remove your own; copy built-in ones to customise." action={<Button variant="primary" onClick={() => setEdit({ ...blank })}><Plus className="h-4 w-4" />New question</Button>} />
      <Card className="mb-5 grid gap-3 p-4 sm:grid-cols-5">
        <Input placeholder="Search questions…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search" className="sm:col-span-2" />
        <Select value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} aria-label="Topic"><option value="">All topics</option>{topics.map((t) => <option key={t}>{t}</option>)}</Select>
        <Select value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })} aria-label="Difficulty"><option value="">Any difficulty</option>{[1, 2, 3, 4].map((d) => <option key={d} value={d}>Level {d}</option>)}</Select>
        <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label="Question type"><option value="">Any type</option>{TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}</Select>
        <Select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} aria-label="Source" className="sm:col-span-2"><option value="all">All sources</option><option value="saved">My saved questions</option><option value="ai">Generated from documents</option><option value="manual">Written by me</option><option value="builtin">Curated bank</option></Select>
      </Card>

      {!rows ? <Spinner /> : rows.length === 0 ? (
        <Card><EmptyState icon={<BookOpen className="h-8 w-8" />} title="No questions match" body="Adjust the filters, generate questions from a knowledge collection, or add your own." /></Card>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-subtle">{rows.length} question{rows.length === 1 ? "" : "s"}</p>
          {rows.map((q) => (
            <Card key={q.id} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <button className="text-left" onClick={() => setOpen(open === q.id ? null : q.id)} aria-expanded={open === q.id}>
                  <p className="text-[14px] font-medium">{q.question_text}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5"><Badge tone="accent">{q.topic || "No topic"}</Badge><Badge>Level {q.difficulty}</Badge><Badge>{q.question_type.replace("_", " ")}</Badge>{q.builtin ? <Badge>Curated</Badge> : q.origin === "ai" ? <Badge tone="good">Generated</Badge> : <Badge tone="good">Mine</Badge>}{q.source_document && !q.builtin && <Badge title={q.source_section}>{q.source_document}{q.source_section ? ` › ${q.source_section}` : ""}</Badge>}</div>
                </button>
                <div className="flex shrink-0 gap-1">
                  <Button size="icon" variant="ghost" onClick={() => setEdit(toDraft(q, q.builtin))} aria-label={q.builtin ? "Copy to my bank" : "Edit question"} title={q.builtin ? "Copy to my bank" : "Edit"}><Pencil className="h-4 w-4" /></Button>
                  {!q.builtin && <Button size="icon" variant="ghost" onClick={() => remove(q)} aria-label="Delete question"><Trash2 className="h-4 w-4" /></Button>}
                </div>
              </div>
              {open === q.id && (
                <div className="mt-4 space-y-3 border-t border-line pt-4 text-[13px]">
                  {q.options.length > 0 && <ul className="space-y-1">{q.options.map((o) => <li key={o.id} className={q.correct_ids.includes(o.id) ? "font-medium text-good" : "text-muted"}>{o.id.toUpperCase()}. {o.text}{q.correct_ids.includes(o.id) ? " ✓" : ""}</li>)}</ul>}
                  {q.explanation && <p><span className="font-medium">{q.options.length ? "Explanation" : "Reference answer"}:</span> {q.explanation}</p>}
                  {q.expected_concepts.length > 0 && <div><span className="font-medium">Expected concepts / rubric:</span><ul className="mt-1 list-disc pl-5 text-muted">{q.expected_concepts.map((c) => <li key={c}>{c.slice(0, 200)}</li>)}</ul></div>}
                  {q.sources.map((s, i) => <div key={i} className="rounded-md bg-bg p-2 text-xs text-muted"><span className="font-medium text-ink">{s.location}</span>{s.snippet ? `: “${s.snippet.slice(0, 220)}…”` : ""}</div>)}
                  {q.created_at && <p className="text-xs text-subtle">Created {new Date(q.created_at).toLocaleString()}</p>}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {edit && (
        <div className="fixed inset-0 z-40 grid place-items-center overflow-auto bg-black/30 p-4" role="dialog" aria-modal="true" aria-label="Edit question">
          <Card className="w-full max-w-2xl p-6 shadow-xl">
            <h2 className="mb-4 text-lg font-semibold">{edit.id ? "Edit question" : "New question"}</h2>
            <div className="space-y-4">
              <Field label="Question"><Textarea value={edit.question_text} onChange={(e) => setEdit({ ...edit, question_text: e.target.value })} maxLength={1500} /></Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Topic"><Input value={edit.topic} onChange={(e) => setEdit({ ...edit, topic: e.target.value })} maxLength={120} /></Field>
                <Field label="Difficulty"><Select value={edit.difficulty} onChange={(e) => setEdit({ ...edit, difficulty: Number(e.target.value) })}>{[1, 2, 3, 4].map((d) => <option key={d} value={d}>Level {d}</option>)}</Select></Field>
                <Field label="Type"><Select value={edit.question_type} onChange={(e) => setEdit({ ...edit, question_type: e.target.value })}>{TYPES.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}</Select></Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Source document (optional)"><Input value={edit.source_document} onChange={(e) => setEdit({ ...edit, source_document: e.target.value })} /></Field>
                <Field label="Source section (optional)"><Input value={edit.source_section} onChange={(e) => setEdit({ ...edit, source_section: e.target.value })} /></Field>
              </div>
              <Field label="Expected concepts (one per line)" hint="Used as the evaluation rubric."><Textarea value={edit.expected} onChange={(e) => setEdit({ ...edit, expected: e.target.value })} className="min-h-20" /></Field>
              {isMcq && (
                <>
                  <Field label="Options (one per line; first is A)"><Textarea value={edit.options} onChange={(e) => setEdit({ ...edit, options: e.target.value })} className="min-h-24" /></Field>
                  <Field label="Correct option letters" hint="e.g. b or a,c"><Input value={edit.correct} onChange={(e) => setEdit({ ...edit, correct: e.target.value })} /></Field>
                </>
              )}
              <Field label={isMcq ? "Explanation" : "Reference answer (optional)"}><Textarea value={edit.explanation} onChange={(e) => setEdit({ ...edit, explanation: e.target.value })} className="min-h-20" /></Field>
              {edit.question_text.trim().length > 0 && edit.question_text.trim().length < 8 && <Notice tone="warn">Question is too short.</Notice>}
            </div>
            <div className="mt-6 flex justify-end gap-2"><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" onClick={save} disabled={edit.question_text.trim().length < 8}>Save</Button></div>
          </Card>
        </div>
      )}
    </div>
  );
}
