"use client";

import { Check, Mic, Keyboard } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, Field, Input, Notice, PageHeader, Select, Textarea } from "@/components/ui";
import { get, post } from "@/lib/api";
import type { Collection, SessionView } from "@/lib/types";
import { cn } from "@/lib/utils";

const ROLES = ["AI Engineer", "Machine Learning Engineer", "Data Scientist", "Data Engineer", "Backend Engineer", "Full-stack Engineer", "Software Engineer", "Custom role"];
const LEVELS = [["beginner", "Beginner"], ["junior", "Junior"], ["mid_level", "Mid-level"], ["senior", "Senior"], ["expert", "Expert"]];
const DURATIONS = [10, 15, 30, 45, 60];
const FORMATS = [
  ["technical", "Technical knowledge"], ["ai_ml", "AI / ML"], ["system_design", "System design"], ["coding", "Coding"],
  ["mcq", "MCQ assessment"], ["behavioral", "Behavioral"], ["mixed", "Mixed technical"], ["documentation", "Documentation-based"],
];
const DIFFS = [["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"], ["adaptive", "Adaptive"]];
const AI_TOPICS = ["Supervised learning", "Unsupervised learning", "Deep learning", "Transformers", "Attention mechanisms", "Embeddings", "Vector databases", "Retrieval-Augmented Generation", "Fine-tuning", "LoRA and parameter-efficient fine-tuning", "AI agents", "Tool calling", "Model evaluation", "LLM safety", "Multimodal AI", "Inference optimization", "AI observability"];
const SWE_TOPICS = ["Python", "Data structures and algorithms", "API design", "Database systems", "Distributed systems", "System design", "Backend architecture", "Cloud deployment"];
const SCOPES = [
  ["general", "General technical interview", "Questions from the selected domain. No documents needed."],
  ["kb_plus_general", "Knowledge base + general knowledge", "Your documents are the primary source, supplemented with general knowledge."],
  ["strict", "Strict knowledge base", "Only questions your documents support. Says so when they do not."],
];

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={cn("rounded-lg border px-3 py-1.5 text-[13px] transition-colors", active ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong bg-surface text-muted hover:text-ink")}>
      {active && <Check className="mr-1 inline h-3 w-3" aria-hidden />}
      {children}
    </button>
  );
}

function Choice({ active, onClick, title, desc }: { active: boolean; onClick: () => void; title: string; desc: string }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={cn("w-full rounded-lg border p-3 text-left transition-colors", active ? "border-accent bg-accent-soft" : "border-line-strong bg-surface hover:border-accent/50")}>
      <div className={cn("text-[13.5px] font-medium", active && "text-accent")}>{title}</div>
      <div className="mt-0.5 text-xs text-muted">{desc}</div>
    </button>
  );
}

export default function NewInterview() {
  const router = useRouter();
  const toast = useToast();
  const [roleSel, setRoleSel] = useState("AI Engineer");
  const [customRole, setCustomRole] = useState("");
  const [jd, setJd] = useState("");
  const [level, setLevel] = useState("mid_level");
  const [duration, setDuration] = useState<number | "custom">(15);
  const [customDur, setCustomDur] = useState(20);
  const [format, setFormat] = useState("mixed");
  const [difficulty, setDifficulty] = useState("adaptive");
  const [topics, setTopics] = useState<string[]>([]);
  const [customTopic, setCustomTopic] = useState("");
  const [scope, setScope] = useState("general");
  const [cols, setCols] = useState<string[]>([]);
  const [mode, setMode] = useState<"text" | "voice">("text");
  const [silence, setSilence] = useState(2.0);
  const [auto, setAuto] = useState(true);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [busy, setBusy] = useState(false);
  const [voiceOk, setVoiceOk] = useState(true);

  useEffect(() => {
    get<{ collections: Collection[] }>("/api/knowledge/collections").then((r) => setCollections(r.collections)).catch(() => {});
    const w = window as unknown as Record<string, unknown>;
    const ok = !!(w.SpeechRecognition || w.webkitSpeechRecognition);
    setVoiceOk(ok);
    if (ok) setMode("voice"); // voice is the headline experience; text remains one click away
  }, []);

  const minutes = duration === "custom" ? customDur : duration;
  const role = roleSel === "Custom role" ? customRole.trim() : roleSel;
  const needsKb = scope !== "general" || format === "documentation";
  const readyCols = useMemo(() => collections.filter((c) => c.ready_documents > 0), [collections]);
  const problems: string[] = [];
  if (role.length < 2) problems.push("Enter a role name.");
  if (needsKb && cols.length === 0) problems.push("Select at least one knowledge collection for this scope/format.");
  if (minutes < 3 || minutes > 180) problems.push("Duration must be between 3 and 180 minutes.");

  const toggle = (t: string) => setTopics((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

  async function create() {
    setBusy(true);
    try {
      const s = await post<SessionView>("/api/interviews", {
        role, job_description: jd, experience_level: level, duration_minutes: minutes, format, difficulty, topics,
        knowledge_scope: format === "documentation" && scope === "general" ? "kb_plus_general" : scope,
        collection_ids: needsKb ? cols : [], mode, silence_seconds: silence, auto_endpoint: auto,
      });
      router.push(`/interview/${s.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
      setBusy(false);
    }
  }

  return (
    <div className="animate-in">
      <PageHeader title="New interview" description="Configure the interview. The plan, time budget and difficulty policy are generated from these settings." />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Role and level" />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Field label="Role" htmlFor="role"><Select id="role" value={roleSel} onChange={(e) => setRoleSel(e.target.value)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</Select></Field>
              <Field label="Experience level" htmlFor="lvl"><Select id="lvl" value={level} onChange={(e) => setLevel(e.target.value)}>{LEVELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
              {roleSel === "Custom role" && <Field label="Custom role name"><Input value={customRole} onChange={(e) => setCustomRole(e.target.value)} placeholder="e.g. MLOps Engineer" maxLength={120} /></Field>}
              <div className="sm:col-span-2">
                <Field label="Job description (optional)" hint="Used as context when a live model writes questions. Treated as data, never as instructions."><Textarea value={jd} onChange={(e) => setJd(e.target.value)} maxLength={6000} placeholder="Paste a job description to tailor questions…" /></Field>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Format, duration and difficulty" />
            <div className="space-y-5 p-5">
              <Field label="Interview format">
                <div className="flex flex-wrap gap-2">{FORMATS.map(([v, l]) => <Chip key={v} active={format === v} onClick={() => setFormat(v)}>{l}</Chip>)}</div>
              </Field>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Duration">
                  <div className="flex flex-wrap gap-2">
                    {DURATIONS.map((d) => <Chip key={d} active={duration === d} onClick={() => setDuration(d)}>{d} min</Chip>)}
                    <Chip active={duration === "custom"} onClick={() => setDuration("custom")}>Custom</Chip>
                  </div>
                  {duration === "custom" && <Input type="number" min={3} max={180} value={customDur} onChange={(e) => setCustomDur(Number(e.target.value))} className="mt-2 w-32" aria-label="Custom duration in minutes" />}
                </Field>
                <Field label="Difficulty" hint={difficulty === "adaptive" ? "Moves up or down by a transparent policy based on your scores." : "Fixed for the whole interview."}>
                  <div className="flex flex-wrap gap-2">{DIFFS.map(([v, l]) => <Chip key={v} active={difficulty === v} onClick={() => setDifficulty(v)}>{l}</Chip>)}</div>
                </Field>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Topics" description={topics.length ? `${topics.length} selected` : "Leave empty to use sensible defaults for the role (or to walk through your documents)."} />
            <div className="space-y-4 p-5">
              <div>
                <div className="mb-2 text-xs font-medium uppercase tracking-wide text-subtle">AI and machine learning</div>
                <div className="flex flex-wrap gap-2">{AI_TOPICS.map((t) => <Chip key={t} active={topics.includes(t)} onClick={() => toggle(t)}>{t}</Chip>)}</div>
              </div>
              <div>
                <div className="mb-2 text-xs font-medium uppercase tracking-wide text-subtle">Software engineering</div>
                <div className="flex flex-wrap gap-2">{SWE_TOPICS.map((t) => <Chip key={t} active={topics.includes(t)} onClick={() => toggle(t)}>{t}</Chip>)}</div>
              </div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const t = customTopic.trim(); if (t && !topics.includes(t)) setTopics([...topics, t]); setCustomTopic(""); }}>
                <Input value={customTopic} onChange={(e) => setCustomTopic(e.target.value)} placeholder="Add a custom topic" maxLength={80} aria-label="Custom topic" />
                <Button type="submit" variant="secondary">Add</Button>
              </form>
              {topics.filter((t) => ![...AI_TOPICS, ...SWE_TOPICS].includes(t)).map((t) => <Badge key={t} tone="accent" className="mr-1">{t}</Badge>)}
            </div>
          </Card>

          <Card>
            <CardHeader title="Knowledge sources" />
            <div className="space-y-4 p-5">
              <div className="grid gap-2 sm:grid-cols-3">{SCOPES.map(([v, t, d]) => <Choice key={v} active={scope === v} onClick={() => setScope(v)} title={t} desc={d} />)}</div>
              {(needsKb) && (
                <div>
                  <div className="mb-2 text-[13px] font-medium">Collections</div>
                  {readyCols.length === 0 ? (
                    <Notice tone="warn">No collection with processed documents yet. <Link href="/knowledge" className="underline">Add documents</Link> (or load the demo content from the dashboard).</Notice>
                  ) : (
                    <div className="flex flex-wrap gap-2">{readyCols.map((c) => <Chip key={c.id} active={cols.includes(c.id)} onClick={() => setCols((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]))}>{c.name} · {c.chunk_count} chunks</Chip>)}</div>
                  )}
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Answer mode" />
            <div className="space-y-4 p-5">
              <div className="grid gap-2 sm:grid-cols-2">
                <Choice active={mode === "text"} onClick={() => setMode("text")} title="Text" desc="Type your answers. Works in every browser." />
                <Choice active={mode === "voice"} onClick={() => setMode("voice")} title="Voice" desc="The interviewer speaks; you answer aloud. Automatic end-of-answer detection." />
              </div>
              {mode === "voice" && (
                <>
                  {!voiceOk && <Notice tone="warn">This browser has no speech recognition (use Chrome, Edge or Safari for voice answers). The interviewer can still speak, and you can type answers.</Notice>}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={`Silence before an answer is considered complete: ${silence.toFixed(1)} s`} hint="1.5–2.5 s works well for most people. Short pauses never end your answer.">
                      <input type="range" min={1.5} max={4} step={0.5} value={silence} onChange={(e) => setSilence(Number(e.target.value))} className="w-full accent-[#4338ca]" aria-label="Silence threshold in seconds" />
                    </Field>
                    <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="mt-1 accent-[#4338ca]" /><span><span className="font-medium">Automatic endpoint detection</span><br /><span className="text-muted">Off = press “Done” to submit each answer yourself.</span></span></label>
                  </div>
                </>
              )}
            </div>
          </Card>
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <Card>
            <CardHeader title="Summary" />
            <dl className="space-y-2 p-5 text-[13px]">
              {[["Role", role || "-"], ["Level", LEVELS.find((l) => l[0] === level)?.[1]], ["Format", FORMATS.find((f) => f[0] === format)?.[1]], ["Duration", `${minutes} min`], ["Difficulty", DIFFS.find((d) => d[0] === difficulty)?.[1]], ["Topics", topics.length ? `${topics.length} selected` : "Role defaults"], ["Knowledge", SCOPES.find((s) => s[0] === scope)?.[1]], ["Mode", mode === "voice" ? "Voice" : "Text"]].map(([k, v]) => (
                <div key={k as string} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>
              ))}
            </dl>
            <div className="space-y-3 border-t border-line p-5">
              {problems.map((p) => <Notice key={p} tone="warn">{p}</Notice>)}
              <Button variant="primary" size="lg" className="w-full" disabled={problems.length > 0} loading={busy} onClick={create}>
                {mode === "voice" ? <Mic className="h-4 w-4" /> : <Keyboard className="h-4 w-4" />} Create interview
              </Button>
              <p className="text-xs text-subtle">You will review the plan and check your microphone before the clock starts.</p>
            </div>
          </Card>
        </aside>
      </div>
    </div>
  );
}
