"use client";

import { AudioLines, Bot, CheckCircle2, Keyboard, Loader2, Lock, Mic, MicOff, Pause, Play, RotateCcw, ShieldAlert, SkipForward, Square, Volume2 } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AiModeBadge, Logo } from "@/components/app-shell";
import { AuroraBackdrop, Equalizer } from "@/components/motion";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, Notice, Progress, Spinner, Textarea } from "@/components/ui";
import { useVoice } from "@/hooks/useVoice";
import { ApiError, get, post } from "@/lib/api";
import type { AnswerResult, PublicQuestion, SessionView } from "@/lib/types";
import { cn, formatClock } from "@/lib/utils";

type Ui = "loading" | "lobby" | "asking" | "answering" | "reviewing" | "evaluating" | "preparing" | "paused" | "done" | "ended";
type LastEval = AnswerResult["result"]["evaluation"] & { levelNote?: string | null; followupKind?: string | null };

const PHASE_LABEL: Record<string, string> = { introduction: "Introduction", core: "Core questions", advanced: "Advanced", practical: "Practical scenario" };
const TYPE_LABEL: Record<string, string> = { conceptual: "Conceptual", mcq: "Multiple choice", multi_mcq: "Multi-select", assertion_reason: "Assertion & reason", scenario: "Scenario", coding: "Coding", system_design: "System design", behavioral: "Behavioral", documentation: "Documentation", short_answer: "Short answer" };

function optionsSpoken(q: PublicQuestion) {
  return q.options.length ? " " + q.options.map((o) => `Option ${o.id.toUpperCase()}: ${o.text}.`).join(" ") : "";
}

export default function InterviewRoom() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();

  const [sv, setSv] = useState<SessionView | null>(null);
  const [ui, setUi] = useState<Ui>("loading");
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [lastEval, setLastEval] = useState<LastEval | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [qElapsed, setQElapsed] = useState(0);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [review, setReview] = useState(false);
  const [bargeIn, setBargeIn] = useState(true);
  const [micAsked, setMicAsked] = useState(false);
  const [leaves, setLeaves] = useState(0);
  const [leftWarn, setLeftWarn] = useState(false);

  const sync = useRef({ remaining: 0, qElapsed: 0, at: 0, paused: true });
  const submitting = useRef(false);
  const warned = useRef<Set<number>>(new Set());
  const textRef = useRef("");
  const uiRef = useRef<Ui>("loading");
  const svRef = useRef<SessionView | null>(null);
  const presenting = useRef<string | null>(null);
  const handleSubmitRef = useRef<(t: string, m: "text" | "voice" | "option", inc?: boolean) => Promise<void>>(async () => {});

  const setUiBoth = (u: Ui) => {
    uiRef.current = u;
    setUi(u);
  };
  textRef.current = text;
  svRef.current = sv;
  const finishTo = useCallback(
    (to: string) => {
      window.localStorage.removeItem("im_active"); // release the focus lock
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      router.replace(to);
    },
    [router],
  );

  const cfg = sv?.config;
  const voiceMode = cfg?.mode === "voice";
  const voice = useVoice({
    lang: cfg?.language || "en-US",
    silenceSeconds: cfg?.silence_seconds || 2,
    autoEndpoint: cfg?.auto_endpoint ?? true,
    bargeIn,
    onEndpoint: (t) => {
      if (review) {
        setText(t);
        setUiBoth("reviewing");
      } else void handleSubmitRef.current(t, "voice");
    },
  });
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  // ---------- timer (server-authoritative; counted down locally and re-synced on every response) ----------
  const applyTimer = useCallback((view: SessionView) => {
    sync.current = { remaining: view.timer.remaining_seconds, qElapsed: view.timer.question_elapsed_seconds ?? 0, at: performance.now(), paused: !view.timer.running };
    setRemaining(view.timer.remaining_seconds);
    setQElapsed(view.timer.question_elapsed_seconds ?? 0);
  }, []);

  useEffect(() => {
    const iv = setInterval(() => {
      const s = sync.current;
      if (s.paused) return;
      const dt = (performance.now() - s.at) / 1000;
      setRemaining(Math.max(0, s.remaining - dt));
      setQElapsed(s.qElapsed + dt);
    }, 250);
    return () => clearInterval(iv);
  }, []);

  // time warnings: 5 min, 1 min, 15 s
  useEffect(() => {
    if (!sv || ui === "lobby" || ui === "loading") return;
    for (const t of [300, 60, 15]) {
      if (remaining <= t && remaining > 0 && !warned.current.has(t) && sv.timer.duration_seconds > t * 1.2) {
        warned.current.add(t);
        toast(t === 300 ? "5 minutes remaining" : t === 60 ? "1 minute remaining" : "15 seconds remaining", t === 15 ? "warn" : "info");
      }
    }
  }, [remaining, sv, ui, toast]);

  // ---------- presenting a question ----------
  const present = useCallback(async (view: SessionView, opts: { intro?: boolean } = {}) => {
    const q = view.current_question;
    if (!q) return;
    presenting.current = q.id;
    setPicked([]);
    const draft = typeof window !== "undefined" ? window.localStorage.getItem(`im_draft_${q.id}`) : null;
    setText(draft ?? "");
    if (view.config.mode === "voice") {
      setUiBoth("asking");
      const spoken = (opts.intro && view.intro ? view.intro + " " : "") + q.text + optionsSpoken(q);
      await voiceRef.current.speak(spoken);
      if (presenting.current !== q.id || uiRef.current === "paused" || uiRef.current === "done") return;
      if (uiRef.current === "asking") {
        setUiBoth("answering");
        voiceRef.current.startListening();
      }
    } else {
      setUiBoth("answering");
    }
  }, []);

  // ---------- load / refresh recovery ----------
  const load = useCallback(async () => {
    try {
      const view = await get<SessionView>(`/api/interviews/${id}`);
      setSv(view);
      applyTimer(view);
      if (view.status === "COMPLETED") return finishTo(`/report/${view.id}`);
      if (view.status === "CANCELLED" || view.status === "FAILED") {
        window.localStorage.removeItem("im_active");
        return setUiBoth("ended");
      }
      if (view.status === "WAITING_FOR_ANSWER" || view.status === "PAUSED") window.localStorage.setItem("im_active", view.id);
      if (view.status === "PAUSED") return setUiBoth("paused");
      if (view.status === "WAITING_FOR_ANSWER" && view.current_question) {
        // Recovering after a refresh: voice needs a click (autoplay/mic policies), text resumes immediately.
        if (view.config.mode === "voice") setUiBoth("lobby");
        else {
          setUiBoth("answering");
          void present(view);
        }
        return;
      }
      setUiBoth("lobby");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id, finishTo, applyTimer, present]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (sv?.current_question) window.localStorage.setItem(`im_draft_${sv.current_question.id}`, text);
  }, [text, sv?.current_question]);

  // mirror live voice transcript into the editable box
  useEffect(() => {
    if (voiceMode && (voice.phase === "listening" || voice.phase === "candidate_speaking")) setText(voice.transcript);
  }, [voice.transcript, voice.phase, voiceMode]);

  // ---------- actions ----------
  const handleSubmit = useCallback(
    async (answer: string, mode: "text" | "voice" | "option", incomplete = false) => {
      const cur = svRef.current?.current_question;
      if (!cur || submitting.current) return;
      submitting.current = true;
      voiceRef.current.setProcessing();
      voiceRef.current.cancelSpeech();
      setUiBoth("evaluating");
      try {
        const res = await post<AnswerResult>(`/api/interviews/${id}/answer`, {
          question_id: cur.id,
          transcript: answer,
          selected_option_ids: mode === "option" ? picked : [],
          input_mode: mode,
          incomplete,
        });
        window.localStorage.removeItem(`im_draft_${cur.id}`);
        setLastEval({ ...res.result.evaluation, levelNote: res.result.level_change?.reason ?? null, followupKind: res.result.followup?.kind ?? null });
        setSv(res.session);
        applyTimer(res.session);
        if (res.result.completed || res.session.status === "COMPLETED") {
          setUiBoth("done");
          if (res.session.config.mode === "voice" && res.session.closing) await voiceRef.current.speak(res.session.closing);
          finishTo(`/report/${id}`);
          return;
        }
        setUiBoth("preparing");
        submitting.current = false;
        await present(res.session);
      } catch (e) {
        submitting.current = false;
        const err = e as ApiError;
        if (err.code === "option_unclear") {
          toast(err.message, "warn");
          setUiBoth("answering");
          if (voiceRef.current && cfg?.mode === "voice") voiceRef.current.startListening();
        } else if (err.code === "time_up") {
          finishTo(`/report/${id}`);
        } else {
          toast(err.message, "error");
          setUiBoth("answering");
        }
      } finally {
        submitting.current = false;
      }
    },
    [id, picked, finishTo, toast, applyTimer, present, cfg?.mode],
  );
  handleSubmitRef.current = handleSubmit;

  // auto-finish when the clock hits zero: preserve what has been said so far, mark incomplete
  useEffect(() => {
    if (!sv || remaining > 0 || !["answering", "asking", "reviewing"].includes(ui) || submitting.current) return;
    const partial = (voiceMode ? voice.transcript || textRef.current : textRef.current).trim();
    voiceRef.current.setIdle();
    toast("Time is up. Saving your answer and finishing the interview.", "warn");
    void handleSubmit(partial, sv.current_question?.options.length ? "option" : voiceMode ? "voice" : "text", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, ui]);

  async function begin() {
    if (!sv) return;
    setUiBoth("loading");
    try {
      if (voiceMode && !voice.micReady) await voice.enableMic(); // user gesture: request mic (denial just disables auto-listen)
      window.localStorage.setItem("im_active", id);
      try { await document.documentElement.requestFullscreen?.(); } catch { /* fullscreen is best-effort */ }
      let view = sv;
      if (sv.status === "READY") view = await post<SessionView>(`/api/interviews/${id}/start`);
      setSv(view);
      applyTimer(view);
      await present(view, { intro: sv.status === "READY" });
    } catch (e) {
      setError((e as Error).message);
      setUiBoth("lobby");
    }
  }

  async function pause() {
    voice.setIdle();
    try {
      const v = await post<SessionView>(`/api/interviews/${id}/pause`);
      setSv(v);
      applyTimer(v);
      setUiBoth("paused");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function resume() {
    try {
      const v = await post<SessionView>(`/api/interviews/${id}/resume`);
      setSv(v);
      applyTimer(v);
      if (voiceMode && !voice.micReady) await voice.enableMic();
      await present(v);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function skip() {
    voice.setIdle();
    setUiBoth("preparing");
    try {
      const r = await post<{ result: { completed: boolean }; session: SessionView }>(`/api/interviews/${id}/next`);
      setSv(r.session);
      applyTimer(r.session);
      if (r.result.completed) return finishTo(`/report/${id}`);
      await present(r.session);
    } catch (e) {
      toast((e as Error).message, "error");
      setUiBoth("answering");
    }
  }

  async function endInterview() {
    setConfirmEnd(false);
    voice.setIdle();
    const partial = (voiceMode ? voice.transcript || text : text).trim();
    try {
      if (partial && sv?.current_question && uiRef.current !== "paused") {
        await post(`/api/interviews/${id}/answer`, { question_id: sv.current_question.id, transcript: partial, input_mode: voiceMode ? "voice" : "text", incomplete: true }).catch(() => {});
      }
      const hasQ = (await get<SessionView>(`/api/interviews/${id}`)).status;
      if (hasQ !== "COMPLETED") await post(`/api/interviews/${id}/complete`);
      finishTo(`/report/${id}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  // ---------- focus lock ----------
  // Browsers cannot forbid switching tabs, so the room (1) blocks in-app navigation (see AppShell), reload/close
  // and the Back button, and (2) detects when the candidate leaves this tab or fullscreen and records it.
  const locked = ["asking", "answering", "reviewing", "evaluating", "preparing", "paused"].includes(ui);
  useEffect(() => {
    if (!locked) return;
    const onBefore = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const onPop = () => { history.pushState(null, "", location.href); toast("Finish or end the interview before leaving.", "warn"); };
    const onVis = () => { if (document.hidden) { setLeaves((n) => n + 1); setLeftWarn(true); } };
    const onFs = () => { if (!document.fullscreenElement && uiRef.current !== "done") { setLeftWarn(true); } };
    history.pushState(null, "", location.href);
    window.addEventListener("beforeunload", onBefore);
    window.addEventListener("popstate", onPop);
    document.addEventListener("visibilitychange", onVis);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      window.removeEventListener("beforeunload", onBefore);
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("visibilitychange", onVis);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, [locked, toast]);

  // ---------- derived UI state ----------
  const q = sv?.current_question ?? null;
  const status = useMemo(() => {
    if (ui === "evaluating") return { label: "Evaluating your answer…", tone: "busy" as const };
    if (ui === "preparing") return { label: "Preparing the next question…", tone: "busy" as const };
    if (ui === "done") return { label: "Interview complete. Building your report…", tone: "busy" as const };
    if (ui === "paused") return { label: "Paused", tone: "idle" as const };
    if (ui === "reviewing") return { label: "Review your transcript, then send", tone: "idle" as const };
    if (voiceMode) {
      if (voice.phase === "ai_speaking" || ui === "asking") return { label: "Interviewer is speaking", tone: "speaking" as const };
      if (voice.phase === "candidate_speaking") return { label: "You’re speaking", tone: "you" as const };
      if (voice.phase === "listening") return { label: "Listening", tone: "listening" as const };
    }
    return { label: "Your turn to answer", tone: "idle" as const };
  }, [ui, voice.phase, voiceMode]);

  if (error) return <div className="mx-auto max-w-lg p-10"><Notice tone="bad">{error}</Notice><Button className="mt-4" onClick={() => router.push("/dashboard")}>Back to dashboard</Button></div>;
  if (!sv || ui === "loading") return <div className="grid min-h-screen place-items-center"><Spinner className="h-6 w-6" /></div>;
  if (ui === "ended") return <div className="mx-auto max-w-lg p-10"><Notice>This interview was cancelled or failed.</Notice><Button className="mt-4" onClick={() => router.push("/dashboard")}>Back to dashboard</Button></div>;

  const lowTime = remaining <= 60 && remaining > 0;
  const answering = ui === "answering" || ui === "reviewing";
  const isMcq = !!q && q.options.length > 0;
  const progressPct = sv.progress.planned_roots ? (sv.progress.roots_asked / sv.progress.planned_roots) * 100 : 0;

  // ---------------- lobby ----------------
  if (ui === "lobby") {
    const resumed = sv.status !== "READY";
    return (
      <div className="mx-auto max-w-2xl px-5 py-12 animate-in">
        <Logo className="mb-8" />
        <h1 className="text-2xl font-semibold tracking-tight">{resumed ? "Resume your interview" : "Ready when you are"}</h1>
        <p className="mt-1 text-muted">{sv.role} · {Math.round(sv.timer.duration_seconds / 60)} minutes · {sv.config.mode === "voice" ? "Voice" : "Text"} mode</p>
        <Card className="mt-6">
          <CardHeader title="How this interview will run" />
          <div className="space-y-4 p-5 text-[13.5px]">
            <div className="grid gap-2 sm:grid-cols-4">
              {Object.entries(sv.time_allocation).map(([k, s]) => (
                <div key={k} className="rounded-lg border border-line p-3"><div className="text-xs text-subtle">{k.replace("_", "-")}</div><div className="text-lg font-semibold">{Math.round(s / 60 * 10) / 10} min</div></div>
              ))}
            </div>
            <p className="text-muted">About {sv.progress.planned_roots} main questions, with follow-ups where useful. Difficulty: <strong className="text-ink">{sv.difficulty.setting === "adaptive" ? `adaptive, starting at ${sv.difficulty.label.toLowerCase()}` : sv.difficulty.setting}</strong>. The clock {resumed ? "is running on the server" : "starts when you press Begin"} and survives page refreshes.</p>
            {sv.notices.map((n) => <Notice key={n} tone="warn">{n}</Notice>)}
            <Notice tone="accent"><Lock className="mr-1 inline h-3.5 w-3.5" />Focus mode: once you begin, the interview opens fullscreen, other pages and the Back button are blocked, and leaving the tab is detected and counted. (Browsers cannot literally forbid switching tabs.)</Notice>
            {voiceMode && (
              <div className="space-y-2 rounded-lg border border-line bg-bg p-3">
                <div className="flex items-center gap-2 font-medium">{voice.micReady ? <Mic className="h-4 w-4 text-good" /> : <MicOff className="h-4 w-4 text-subtle" />} Microphone</div>
                {!voice.micReady && !micAsked && <p className="text-muted">Your browser will ask for microphone access when you begin. Audio is processed in the browser for level detection and speech recognition and is never recorded or stored; only the transcript is sent.</p>}
                {voice.micError === "denied" && <Notice tone="warn">Microphone access was denied. You can still hear the interviewer and type answers, or allow the mic in your browser settings and reload.</Notice>}
                {voice.micError === "no_device" && <Notice tone="warn">No microphone found. You can type your answers.</Notice>}
                {!voice.sttSupported && <Notice tone="warn">Speech recognition is not available in this browser, so answers must be typed. Use Chrome, Edge or Safari for spoken answers.</Notice>}
                {!voice.ttsSupported && <Notice tone="warn">Speech synthesis is unavailable; questions will be shown as text only.</Notice>}
                <div className="flex flex-wrap items-center gap-3">
                  <Button size="sm" onClick={async () => { setMicAsked(true); await voice.enableMic(); }}>{voice.micReady ? "Re-test microphone" : "Test microphone"}</Button>
                  {voice.micReady && <div className="flex h-6 flex-1 items-end gap-0.5" aria-label="Microphone level">{voice.levels.map((l, i) => <span key={i} className="w-full rounded-sm bg-accent/70" style={{ height: `${Math.max(6, l * 100)}%` }} />)}</div>}
                </div>
                <p className="text-xs text-subtle">Tip: use headphones so the interviewer’s voice is not picked up by your microphone.</p>
              </div>
            )}
          </div>
        </Card>
        <div className="mt-6 flex items-center gap-3">
          <Button variant="primary" size="lg" onClick={begin}><Play className="h-4 w-4" />{resumed ? "Continue" : "Begin interview"}</Button>
          <Button variant="ghost" onClick={() => router.push("/dashboard")}>Not now</Button>
        </div>
      </div>
    );
  }

  // ---------------- live room ----------------
  return (
    <div className="app-bg flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-4 border-b border-line bg-surface px-5 py-3">
        <div className="flex min-w-0 items-center gap-4">
          <Logo plain className="hidden sm:flex" />
          <div className="min-w-0 truncate text-[13px] text-muted">{sv.role} · {sv.experience_level.replace("_", "-")}</div>
          <AiModeBadge ai={sv.ai} />
          <Badge tone="accent" title="Navigation is locked while the interview runs"><Lock className="h-3 w-3" />Focus mode{leaves > 0 ? ` · ${leaves} tab leave${leaves > 1 ? "s" : ""}` : ""}</Badge>
        </div>
        <div className="flex items-center gap-3">
          <div className={cn("rounded-lg border px-3 py-1 font-mono text-lg font-semibold tabular-nums", lowTime ? "border-red-200 bg-red-50 text-bad" : "border-line")} aria-label={`Time remaining ${formatClock(remaining)}`} role="timer">{formatClock(remaining)}</div>
          <Button size="sm" onClick={pause} disabled={ui === "evaluating" || ui === "preparing"}><Pause className="h-3.5 w-3.5" />Pause</Button>
          <Button size="sm" variant="danger" onClick={() => setConfirmEnd(true)}><Square className="h-3.5 w-3.5" />End</Button>
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-6 px-5 py-6 lg:grid-cols-[1fr_300px]">
        <main className="space-y-4">
          {/* interviewer stage */}
          <section className="bg-hero noise relative isolate overflow-hidden rounded-2xl text-white shadow-[0_24px_60px_-30px_rgba(67,56,202,0.7)]" aria-label="Interviewer">
            <AuroraBackdrop className="opacity-60" />
            <div className={cn("relative z-10 flex items-center gap-5 px-6", voiceMode ? "flex-col py-8 text-center" : "py-5")}>
              <div className={cn("relative grid shrink-0 place-items-center", voiceMode ? "h-36 w-36" : "h-14 w-14")}>
                {["speaking", "listening", "you"].includes(status.tone) && <span className={cn("pulse-ring absolute inset-0 rounded-full", status.tone === "speaking" ? "bg-indigo-400/50" : "bg-emerald-400/40")} />}
                {voiceMode && status.tone === "you" && <span className="pulse-ring absolute inset-0 rounded-full bg-emerald-300/30" style={{ animationDelay: "-0.7s" }} />}
                <span
                  className={cn("relative grid place-items-center rounded-full text-white shadow-xl transition-all duration-150",
                    voiceMode ? "h-28 w-28" : "h-14 w-14",
                    status.tone === "speaking" ? "bg-gradient-to-br from-indigo-400 to-violet-500 shadow-indigo-500/60" : status.tone === "busy" ? "bg-gradient-to-br from-slate-500 to-slate-600" : status.tone === "you" || status.tone === "listening" ? "bg-gradient-to-br from-emerald-400 to-teal-500 shadow-emerald-500/50" : "bg-gradient-to-br from-slate-700 to-slate-900")}
                  style={voiceMode && (status.tone === "you" || status.tone === "listening") ? { transform: `scale(${1 + Math.min(0.35, voice.level * 0.9)})` } : undefined}
                >
                  {status.tone === "busy" ? <Loader2 className={cn("animate-spin", voiceMode ? "h-10 w-10" : "h-6 w-6")} /> : status.tone === "speaking" ? <Volume2 className={voiceMode ? "h-10 w-10" : "h-6 w-6"} /> : status.tone === "listening" || status.tone === "you" ? <Mic className={voiceMode ? "h-10 w-10" : "h-6 w-6"} /> : <Bot className={voiceMode ? "h-10 w-10" : "h-6 w-6"} />}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div className={cn("font-semibold", voiceMode ? "text-xl" : "text-sm")} aria-live="polite">{status.label}</div>
                <div className="text-xs text-indigo-200/70">{voiceMode && voice.hint ? voice.hint : sv.progress.phase !== "introduction" ? PHASE_LABEL[sv.progress.phase] ?? "" : ""}</div>
                {voiceMode && (ui === "answering" || ui === "reviewing") && voice.phase !== "idle" && text && (
                  <p className="mx-auto mt-3 max-w-xl rounded-xl bg-white/10 px-4 py-2.5 text-[14px] italic text-indigo-50" aria-live="off">“{text.slice(-220)}”</p>
                )}
              </div>
              {voiceMode && (
                <Equalizer
                  className="h-12 w-full max-w-md"
                  bars={32}
                  color={status.tone === "speaking" ? "bg-gradient-to-t from-indigo-300 to-fuchsia-200" : "bg-gradient-to-t from-emerald-300 to-teal-200"}
                  level={status.tone === "speaking" || status.tone === "busy" ? undefined : voice.levels}
                />
              )}
            </div>
          </section>

          {/* current question */}
          {q ? (
            <Card className="animate-in p-6" key={q.id}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Badge tone="accent">{q.topic}</Badge>
                <Badge>{TYPE_LABEL[q.question_type] ?? q.question_type}</Badge>
                <Badge>Level {q.difficulty} · {q.difficulty_label}</Badge>
                {q.kind === "followup" && <Badge tone="warn">Follow-up</Badge>}
                {q.ai_mode.startsWith("mock") || q.ai_mode === "bank" ? <Badge title="Written from the curated question bank / templates, not generated by a language model">{q.ai_mode === "bank" ? "Curated bank" : "Template"}</Badge> : null}
              </div>
              <p className="text-[19px] font-medium leading-snug tracking-tight" aria-live="polite">{q.text}</p>
              {q.sources.length > 0 && <p className="mt-3 text-xs text-subtle">Based on: {Array.from(new Set(q.sources.map((s) => s.location || s.document_name))).join(" · ")}</p>}

              {isMcq && (
                <fieldset className="mt-5 space-y-2" disabled={!answering}>
                  <legend className="sr-only">Answer options</legend>
                  {q.options.map((o) => {
                    const on = picked.includes(o.id);
                    return (
                      <label key={o.id} className={cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-[14px] transition-colors", on ? "border-accent bg-accent-soft" : "border-line-strong hover:border-accent/50")}>
                        <input type={q.multi ? "checkbox" : "radio"} name="opt" checked={on} onChange={() => setPicked((p) => (q.multi ? (on ? p.filter((x) => x !== o.id) : [...p, o.id]) : [o.id]))} className="mt-1 accent-[#4338ca]" />
                        <span><span className="mr-2 font-mono text-xs font-semibold text-accent">{o.id.toUpperCase()}</span>{o.text}</span>
                      </label>
                    );
                  })}
                  <p className="text-xs text-subtle">{q.multi ? "Select all that apply. " : ""}{voiceMode ? "You can also say “option B”." : ""}</p>
                </fieldset>
              )}
            </Card>
          ) : (
            <Card className="p-6 text-sm text-muted">Waiting for the next question…</Card>
          )}

          {/* answer area */}
          {q && !isMcq && (
            <Card className="p-4">
              <div className="mb-2 flex items-center justify-between text-[13px]">
                <label htmlFor="ans" className="flex items-center gap-1.5 font-medium">{voiceMode ? <><Mic className="h-3.5 w-3.5" /> Transcript (editable)</> : <><Keyboard className="h-3.5 w-3.5" /> Your answer</>}</label>
                <span className="text-xs text-subtle">Question time {formatClock(qElapsed)}</span>
              </div>
              <Textarea id="ans" value={text} disabled={!answering && ui !== "asking"} onChange={(e) => { setText(e.target.value); if (voiceMode) voice.setTranscript(e.target.value); }} placeholder={voiceMode ? "Your spoken answer appears here as you talk. You can correct it before it is sent." : "Type your answer. Think out loud, trade-offs and examples are welcome."} className="min-h-32" maxLength={12000} />
              {voiceMode && voice.sttError && !["unsupported"].includes(voice.sttError) && (
                <Notice tone="warn" className="mt-2">Speech recognition problem ({voice.sttError}). <button className="underline" onClick={voice.retryRecognition}>Retry</button> or type your answer.</Notice>
              )}
              {voiceMode && !voice.sttSupported && <Notice tone="warn" className="mt-2">Speech recognition isn’t supported in this browser; please type your answer.</Notice>}
            </Card>
          )}

          {q && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="lg" disabled={!answering || (isMcq ? picked.length === 0 && !text.trim() : !text.trim())} onClick={() => (isMcq ? handleSubmit(text, "option") : handleSubmit(text.trim(), voiceMode ? "voice" : "text"))}>
                <CheckCircle2 className="h-4 w-4" />{voiceMode && !isMcq && voice.phase !== "idle" && ui === "answering" ? "Done speaking" : "Submit answer"}
              </Button>
              {voiceMode && ui === "answering" && voice.phase === "idle" && <Button onClick={() => voice.startListening()}><Mic className="h-4 w-4" />Start listening</Button>}
              {voiceMode && (ui === "asking" || voice.phase === "ai_speaking") && <Button onClick={() => { voice.cancelSpeech(); }}><AudioLines className="h-4 w-4" />Skip speech</Button>}
              {voiceMode && ui === "answering" && <Button variant="ghost" onClick={() => { voice.setTranscript(""); setText(""); voice.startListening(); }}><RotateCcw className="h-4 w-4" />Re-record</Button>}
              <Button variant="ghost" onClick={skip} disabled={!answering}><SkipForward className="h-4 w-4" />Skip question</Button>
              {voiceMode && (
                <label className="ml-auto flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} className="accent-[#4338ca]" />Review transcript before sending</label>
              )}
            </div>
          )}
          {voiceMode && <p className="text-xs text-subtle">Voice uses your browser’s speech recognition and speech synthesis in sequence (not real-time audio streaming). {bargeIn ? "Speaking over the interviewer interrupts it." : ""} <button className="underline" onClick={() => setBargeIn((b) => !b)}>{bargeIn ? "Turn off interruption" : "Turn on interruption"}</button> (turn it off if the interviewer’s voice is cutting itself off; headphones help).</p>}
        </main>

        <aside className="space-y-4">
          <Card className="p-4">
            <div className="mb-1 flex justify-between text-[13px]"><span className="font-medium">Progress</span><span className="text-muted">Question {Math.min(sv.progress.roots_asked, sv.progress.planned_roots)} of ~{sv.progress.planned_roots}</span></div>
            <Progress value={progressPct} label="Interview progress" />
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted">
              <div>Answered<br /><span className="text-sm font-semibold text-ink">{sv.progress.questions_answered}</span></div>
              <div>Phase<br /><span className="text-sm font-semibold text-ink">{PHASE_LABEL[sv.progress.phase] ?? sv.progress.phase}</span></div>
              <div>Difficulty<br /><span className="text-sm font-semibold text-ink">{sv.difficulty.label}</span></div>
              <div>Topics<br /><span className="text-sm font-semibold text-ink">{sv.progress.topics_covered.length}</span></div>
            </div>
          </Card>

          {lastEval && (
            <Card className="animate-in p-4" key={lastEval.feedback}>
              <div className="mb-1 flex items-center justify-between text-[13px] font-medium">Last answer <Badge tone={lastEval.overall >= 70 ? "good" : lastEval.overall >= 45 ? "warn" : "bad"}>{lastEval.overall.toFixed(0)}/100</Badge></div>
              <p className="text-[13px] text-muted">{lastEval.feedback}</p>
              {lastEval.levelNote && <p className="mt-2 border-t border-line pt-2 text-xs text-accent">{lastEval.levelNote}</p>}
              <p className="mt-2 text-[11px] text-subtle">{lastEval.ai_mode === "gemini" ? "Scored by a live language model." : lastEval.ai_mode === "deterministic" ? "Option answers are scored exactly." : "Mock AI mode: scored by a deterministic rubric, not a language model."}</p>
            </Card>
          )}

          {sv.history.length > 0 && (
            <Card>
              <div className="border-b border-line px-4 py-2.5 text-[13px] font-medium">Conversation so far</div>
              <ul className="max-h-80 divide-y divide-line overflow-auto">
                {[...sv.history].reverse().map((h) => (
                  <li key={h.question.id} className="px-4 py-3 text-[12.5px]">
                    <div className="font-medium">{h.question.kind === "followup" ? "↳ " : ""}{h.question.text.slice(0, 110)}{h.question.text.length > 110 ? "…" : ""}</div>
                    {h.answer ? <div className="mt-1 text-muted">{h.answer.transcript.slice(0, 120)}{h.answer.transcript.length > 120 ? "…" : ""}</div> : <div className="mt-1 text-subtle">Skipped</div>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {sv.difficulty.log.length > 0 && (
            <Card className="p-4 text-xs text-muted"><div className="mb-1 text-[13px] font-medium text-ink">Difficulty changes</div>{sv.difficulty.log.map((l, i) => <p key={i} className="mt-1">{l.reason}</p>)}</Card>
          )}
          {sv.notices.map((n) => <Notice key={n} tone="warn">{n}</Notice>)}
        </aside>
      </div>

      {leftWarn && locked && ui !== "paused" && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm" role="alertdialog" aria-modal="true" aria-label="You left the interview">
          <Card className="w-full max-w-sm p-6 text-center shadow-2xl">
            <ShieldAlert className="mx-auto mb-3 h-7 w-7 text-warn" />
            <h2 className="text-lg font-semibold">Stay on the interview</h2>
            <p className="mt-1 text-sm text-muted">You left this tab or exited fullscreen{leaves ? ` (${leaves} time${leaves > 1 ? "s" : ""} so far)` : ""}. The clock kept running. Browsers cannot prevent this, but it is recorded here while the interview is live.</p>
            <Button variant="primary" className="mt-5 w-full" onClick={() => { setLeftWarn(false); void document.documentElement.requestFullscreen?.().catch(() => {}); }}>Return to interview</Button>
          </Card>
        </div>
      )}
      {ui === "paused" && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-white/80 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Interview paused">
          <Card className="w-full max-w-sm p-6 text-center shadow-xl">
            <Pause className="mx-auto mb-3 h-6 w-6 text-accent" />
            <h2 className="text-lg font-semibold">Interview paused</h2>
            <p className="mt-1 text-sm text-muted">The clock is stopped. {formatClock(remaining)} remaining.</p>
            <Button variant="primary" className="mt-5 w-full" onClick={resume}><Play className="h-4 w-4" />Resume</Button>
          </Card>
        </div>
      )}
      {confirmEnd && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/30" role="dialog" aria-modal="true" aria-label="End interview">
          <Card className="w-full max-w-sm p-6 shadow-xl">
            <h2 className="text-lg font-semibold">End the interview now?</h2>
            <p className="mt-1 text-sm text-muted">Your answers so far are kept{text.trim() ? ", including your current unsent answer (marked incomplete)" : ""}, and your report is generated.</p>
            <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setConfirmEnd(false)}>Keep going</Button><Button variant="primary" onClick={endInterview}>End and view report</Button></div>
          </Card>
        </div>
      )}
    </div>
  );
}
