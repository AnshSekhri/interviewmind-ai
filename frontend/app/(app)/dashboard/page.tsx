"use client";

import { ArrowUpRight, Library, PlayCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { DemoButton } from "@/components/demo-button";
import { AuroraBackdrop, Equalizer } from "@/components/motion";
import { VoiceStartButton } from "@/components/voice-start-button";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, EmptyState, Field, PageHeader, Select, Spinner } from "@/components/ui";
import { get, post } from "@/lib/api";
import type { Dashboard, SessionView } from "@/lib/types";
import { formatDate, scoreTone } from "@/lib/utils";

const ROLES = ["AI Engineer", "Machine Learning Engineer", "Data Scientist", "Data Engineer", "Backend Engineer", "Full-stack Engineer", "Software Engineer"];

export default function DashboardPage() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState("AI Engineer");
  const [mins, setMins] = useState(10);
  const [mode, setMode] = useState<"text" | "voice">("text");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const toast = useToast();

  useEffect(() => {
    get<Dashboard>("/api/dashboard").then(setData).catch((e) => setError(e.message));
  }, []);

  async function quickStart() {
    setBusy(true);
    try {
      const s = await post<SessionView>("/api/interviews", { role, duration_minutes: mins, format: "mixed", difficulty: "adaptive", experience_level: "mid_level", mode, topics: [] });
      router.push(`/interview/${s.id}`);
    } catch (e) {
      toast((e as Error).message, "error");
      setBusy(false);
    }
  }

  if (error) return <p className="text-sm text-bad">{error}</p>;
  if (!data) return <Spinner />;
  const empty = data.totals.interviews === 0;

  return (
    <div className="animate-in">
      <PageHeader title="Dashboard" description="Your interview practice at a glance. Everything shown here is computed from your own sessions." action={<DemoButton size="md" variant="secondary" label="Load demo content" />} />

      <section className="bg-hero noise relative isolate mb-6 overflow-hidden rounded-2xl p-7 text-white shadow-[0_24px_60px_-34px_rgba(67,56,202,0.8)]">
        <AuroraBackdrop className="opacity-60" />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-lg">
            <h2 className="text-2xl font-semibold tracking-tight">Talk it through, out loud.</h2>
            <p className="mt-1 text-[14px] text-indigo-100/75">Start a 10-minute adaptive voice interview. The interviewer speaks, listens, and follows up on what you say. Uses your browser’s speech recognition (Chrome, Edge or Safari).</p>
            <div className="mt-5"><VoiceStartButton label="Start voice interview" /></div>
          </div>
          <Equalizer className="hidden h-16 w-56 md:flex" bars={22} color="bg-gradient-to-t from-indigo-300 to-fuchsia-200" />
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["Total interviews", data.totals.interviews],
          ["Completed", data.totals.completed],
          ["Average score", data.totals.average_score == null ? "—" : `${data.totals.average_score.toFixed(0)} / 100`],
        ].map(([l, v]) => (
          <Card key={l as string} className="lift p-5">
            <div className="text-[13px] text-muted">{l}</div>
            <div className="mt-1 text-3xl font-semibold tracking-tight">{v}</div>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Recent sessions" action={<Link href="/history" className="text-[13px] text-accent hover:underline">View all</Link>} />
          {empty ? (
            <EmptyState icon={<PlayCircle className="h-8 w-8" />} title="No interviews yet" body="Start your first interview with the quick-start panel, or load the demo content to explore a finished sample report." />
          ) : (
            <ul className="divide-y divide-line">
              {data.recent.map((s) => (
                <li key={s.id}>
                  <Link href={s.status === "COMPLETED" ? `/report/${s.id}` : `/interview/${s.id}`} className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-bg">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <span className="truncate">{s.role}</span>
                        {s.is_sample && <Badge tone="accent">Sample</Badge>}
                      </div>
                      <div className="mt-0.5 text-xs text-subtle">{formatDate(s.created_at)} · {Math.round(s.duration_seconds / 60)} min · {s.questions_answered} answered</div>
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusBadge status={s.status} reason={s.completion_reason} />
                      {s.score != null && <Badge tone={scoreTone(s.score)}>{s.score.toFixed(0)}</Badge>}
                      <ArrowUpRight className="h-4 w-4 text-subtle" aria-hidden />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Quick interview" description="Mixed format, adaptive difficulty." />
          <div className="space-y-4 p-5">
            <Field label="Role" htmlFor="qr"><Select id="qr" value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</Select></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Duration" htmlFor="qd"><Select id="qd" value={mins} onChange={(e) => setMins(Number(e.target.value))}>{[10, 15, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select></Field>
              <Field label="Answer by" htmlFor="qm"><Select id="qm" value={mode} onChange={(e) => setMode(e.target.value as "text" | "voice")}><option value="text">Typing</option><option value="voice">Voice</option></Select></Field>
            </div>
            <Button variant="primary" className="w-full" loading={busy} onClick={quickStart}>Start interview</Button>
            <Link href="/interview/new" className="block text-center text-[13px] text-accent hover:underline">Full setup wizard</Link>
          </div>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader title="Topic performance" description="Weighted by number of questions answered on each topic." />
          {data.topic_performance.length === 0 ? (
            <EmptyState title="No topic data yet" body="Topic scores appear after you complete an interview. Nothing is estimated or pre-filled." />
          ) : (
            <div className="h-72 p-4" role="img" aria-label="Bar chart of average score by topic">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.topic_performance} layout="vertical" margin={{ left: 20, right: 16 }}>
                  <CartesianGrid horizontal={false} stroke="#e6e8ec" />
                  <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 12 }} />
                  <YAxis type="category" dataKey="topic" width={150} tick={{ fontSize: 12 }} />
                  <Tooltip formatter={(v) => [`${Number(v).toFixed(0)} / 100`, "Score"]} />
                  <Bar dataKey="score" radius={[0, 4, 4, 0]}>
                    {data.topic_performance.map((t) => <Cell key={t.topic} fill={t.score >= 70 ? "#0f7b4f" : t.score >= 45 ? "#c47f10" : "#b42318"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Knowledge collections" />
          <EmptyState
            icon={<Library className="h-8 w-8" />}
            title={data.collections ? `${data.collections} collection${data.collections > 1 ? "s" : ""}` : "No collections yet"}
            body={data.collections ? "Use them for grounded interviews and question generation." : "Upload documents to run interviews grounded in your own material."}
            action={<Link href="/knowledge"><Button size="sm">Open knowledge base</Button></Link>}
          />
        </Card>
      </div>
    </div>
  );
}
