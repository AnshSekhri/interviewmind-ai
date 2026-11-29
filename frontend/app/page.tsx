import { Activity, AudioLines, BookMarked, Brain, Code2, FileText, Gauge, Layers, ListChecks, MessageSquareText, Mic, Network, Presentation, ScrollText, ShieldCheck, Sparkles, Users, Workflow } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/app-shell";
import { DemoButton } from "@/components/demo-button";
import { AuroraBackdrop, Equalizer, NeuralMesh, Reveal, Typewriter } from "@/components/motion";
import { VoiceStartButton } from "@/components/voice-start-button";

const MODES: [typeof Brain, string, string][] = [
  [Brain, "Technical knowledge", "Concept questions with adaptive follow-ups."],
  [Sparkles, "AI / ML", "Transformers, RAG, agents, evaluation, safety."],
  [Network, "System design", "Architecture trade-offs and scaling reasoning."],
  [Code2, "Coding", "Algorithmic reasoning explained out loud."],
  [ListChecks, "MCQ assessment", "Single, multi-select and assertion-reason items."],
  [Users, "Behavioral", "STAR-structured stories, judged on substance."],
  [Presentation, "Mixed", "A realistic blend, paced by the clock."],
  [FileText, "Documentation-based", "Questions generated from your own documents."],
];

const LEVELS = [
  ["1", "Foundational", "What is an embedding?"],
  ["2", "Applied", "How are embeddings used in semantic search?"],
  ["3", "Advanced", "How would you choose an embedding model for a domain-specific retrieval system?"],
  ["4", "Expert", "How would you evaluate retrieval quality and reduce semantic retrieval failures in production?"],
];

const TOPICS = ["Transformers", "Attention", "Embeddings", "Vector databases", "RAG", "Fine-tuning", "LoRA", "AI agents", "Tool calling", "Model evaluation", "LLM safety", "Inference optimization", "Observability", "Python", "Algorithms", "API design", "Databases", "Distributed systems", "System design", "Cloud deployment"];
const DIMS = ["Technical correctness", "Conceptual understanding", "Depth of explanation", "Practical application", "Problem-solving approach", "Communication clarity", "Trade-off awareness"];

export default function Landing() {
  return (
    <div className="bg-bg">
      {/* ================= HERO ================= */}
      <section className="bg-hero noise relative isolate overflow-hidden text-white">
        <AuroraBackdrop />
        <NeuralMesh className="opacity-60" />
        <header className="relative z-20 mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
          <Logo className="text-white [&_span.text-subtle]:text-white/50" />
          <nav className="hidden items-center gap-7 text-[13.5px] text-white/70 md:flex" aria-label="Sections">
            {[["#how", "How it works"], ["#voice", "Voice"], ["#knowledge", "Knowledge base"], ["#adaptive", "Adaptive"], ["#report", "Report"]].map(([h, l]) => (
              <a key={h} href={h} className="transition-colors hover:text-white">{l}</a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Link href="/dashboard" className="hidden rounded-lg px-3 py-2 text-[13.5px] font-medium text-white/70 hover:text-white sm:block">Dashboard</Link>
            <DemoButton size="md" variant="secondary" label="Try the demo" className="glass border-white/20 bg-transparent text-white hover:bg-white/15" />
          </div>
        </header>

        <div className="relative z-10 mx-auto grid max-w-6xl items-center gap-14 px-5 pb-28 pt-12 lg:grid-cols-[1.05fr_0.95fr] lg:pt-20">
          <div>
            <Reveal>
              <p className="glass mb-6 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium text-indigo-100">
                <span className="relative flex h-2 w-2"><span className="pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" /></span>
                Voice-first · Adaptive · Grounded in your docs
              </p>
            </Reveal>
            <Reveal delay={80}><h1 className="text-shimmer text-5xl font-semibold leading-[1.05] tracking-tight md:text-7xl">Your next technical interview starts here.</h1></Reveal>
            <Reveal delay={160}>
              <p className="mt-6 max-w-xl text-lg text-indigo-100/80">Practice with an AI interviewer that listens, adapts, and evaluates your technical understanding using your own knowledge sources.</p>
            </Reveal>
            <Reveal delay={240}>
              <div className="mt-9 flex flex-wrap items-center gap-3">
                <VoiceStartButton />
                <Link href="/interview/new" className="glass inline-flex h-11 items-center rounded-lg px-6 text-[15px] font-medium text-white transition-colors hover:bg-white/15">Customize an interview</Link>
              </div>
              <p className="mt-4 max-w-lg text-[13px] text-indigo-200/60">No account or API key needed. Voice uses your browser’s speech recognition (Chrome / Edge / Safari). Without a Gemini key the app runs in clearly-labeled Mock AI mode.</p>
            </Reveal>
          </div>

          {/* floating live-room preview (illustration, no real data) */}
          <Reveal delay={200}>
            <div className="relative" aria-hidden>
              <div className="float glass relative rounded-2xl p-5 shadow-[0_30px_80px_-30px_rgba(99,102,241,0.7)]">
                <div className="mb-4 flex items-center justify-between text-xs text-indigo-200/70">
                  <span className="flex items-center gap-2 font-medium text-white"><span className="h-2 w-2 rounded-full bg-emerald-400" /> Live interview · illustration</span>
                  <span className="font-mono">08:42</span>
                </div>
                <div className="mb-4 flex items-center gap-4">
                  <div className="relative grid h-16 w-16 shrink-0 place-items-center">
                    <span className="pulse-ring absolute inset-0 rounded-full bg-indigo-400/50" />
                    <span className="breathe relative grid h-16 w-16 place-items-center rounded-full bg-gradient-to-br from-indigo-400 to-violet-500 shadow-lg shadow-indigo-500/50"><AudioLines className="h-7 w-7 text-white" /></span>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-indigo-200">Interviewer is speaking</div>
                    <div className="text-[11px] text-indigo-200/60">Level 3 · Advanced · RAG</div>
                  </div>
                </div>
                <p className="min-h-[3.6rem] rounded-xl bg-white/5 p-3.5 text-[15px] font-medium leading-snug text-white">
                  <Typewriter phrases={["Your knowledge base changes every day. Which approach would you prefer, RAG or fine-tuning, and why?", "How would you evaluate retrieval quality and reduce semantic retrieval failures in production?"]} />
                </p>
                <Equalizer className="mt-4" bars={34} color="bg-gradient-to-t from-indigo-400 to-fuchsia-300" />
                <div className="mt-3 rounded-lg border border-white/10 p-3 text-[13px] text-indigo-100/70">“I’d prefer RAG, because updating the index is cheaper than retraining…”</div>
              </div>
              <div className="glass float absolute -left-6 -top-5 hidden rounded-xl px-3 py-2 text-xs text-indigo-100 sm:block" style={{ animationDelay: "-2s" }}><span className="text-emerald-300">●</span> Listening…</div>
              <div className="glass float absolute -bottom-5 -right-4 hidden rounded-xl px-3 py-2 text-xs text-indigo-100 sm:block" style={{ animationDelay: "-4s" }}><Gauge className="mr-1 inline h-3.5 w-3.5 text-indigo-300" />Difficulty ↑ strong answer</div>
            </div>
          </Reveal>
        </div>
        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-bg to-transparent" />
      </section>

      {/* ================= TOPIC MARQUEE ================= */}
      <div className="overflow-hidden border-b border-line bg-surface py-4" aria-label="Topics covered">
        <div className="marquee flex w-max gap-3">
          {[...TOPICS, ...TOPICS].map((t, i) => <span key={i} className="rounded-full border border-line px-3.5 py-1 text-[13px] text-muted">{t}</span>)}
        </div>
      </div>

      {/* ================= HOW ================= */}
      <section id="how" className="mx-auto max-w-6xl px-5 py-24">
        <Reveal><h2 className="text-3xl font-semibold tracking-tight md:text-4xl">From setup to scorecard in four steps</h2></Reveal>
        <div className="relative mt-12 grid gap-6 md:grid-cols-4">
          <div className="absolute left-[12%] right-[12%] top-7 hidden border-t border-dashed border-line-strong md:block" />
          {([[Workflow, "Configure", "Role, level, duration, format, topics and (optionally) your documents."], [Mic, "Converse", "Answer by voice or text. One question at a time, with follow-ups on what you actually said."], [Gauge, "Adapt", "Difficulty moves up or down by a transparent, logged policy, never at random."], [ScrollText, "Review", "A rubric-based report with evidence, ideal answers and a study plan."]] as const).map(([Icon, t, d], i) => (
            <Reveal key={t} delay={i * 110}>
              <div className="lift relative h-full rounded-2xl border border-line bg-surface p-5">
                <div className="relative z-10 mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-lg shadow-indigo-500/30"><Icon className="h-6 w-6" aria-hidden /></div>
                <div className="text-xs font-medium text-accent">Step {i + 1}</div>
                <h3 className="mt-0.5 text-lg font-semibold">{t}</h3>
                <p className="mt-1.5 text-[13.5px] text-muted">{d}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ================= VOICE ================= */}
      <section id="voice" className="bg-hero noise relative isolate overflow-hidden text-white">
        <AuroraBackdrop className="opacity-70" />
        <div className="relative z-10 mx-auto grid max-w-6xl items-center gap-14 px-5 py-24 lg:grid-cols-2">
          <Reveal>
            <div className="relative mx-auto grid aspect-square w-full max-w-sm place-items-center" aria-hidden>
              <div className="spin-slow absolute inset-0 rounded-full border border-dashed border-indigo-300/30" />
              <div className="spin-slow absolute inset-8 rounded-full border border-indigo-300/20" style={{ animationDirection: "reverse" }} />
              <span className="pulse-ring absolute h-40 w-40 rounded-full bg-indigo-400/30" />
              <span className="pulse-ring absolute h-40 w-40 rounded-full bg-fuchsia-400/20" style={{ animationDelay: "-0.8s" }} />
              <div className="breathe relative grid h-44 w-44 place-items-center rounded-full bg-gradient-to-br from-indigo-400 via-violet-500 to-fuchsia-500 shadow-[0_0_80px_-10px_rgba(139,92,246,0.9)]">
                <Mic className="h-14 w-14 text-white" />
              </div>
              <Equalizer className="absolute -bottom-2 h-14 w-64" bars={26} color="bg-gradient-to-t from-indigo-300 to-fuchsia-200" />
            </div>
          </Reveal>
          <div>
            <Reveal><p className="mb-3 text-sm font-medium text-indigo-300">Voice interview</p><h2 className="text-3xl font-semibold tracking-tight md:text-5xl">A conversation, not a form.</h2></Reveal>
            <Reveal delay={100}><p className="mt-4 text-indigo-100/75">The interviewer speaks each question, listens, notices when you have finished (about two seconds of silence after speech, configurable), transcribes your answer, evaluates it, and asks the next question. No submit button. Speak over the interviewer and it stops talking.</p></Reveal>
            <Reveal delay={180}>
              <ul className="mt-6 grid gap-2.5 text-[13.5px] text-indigo-100/85 sm:grid-cols-2">
                {["Live level meter + waveform", "Editable live transcript", "Barge-in: interrupt the AI", "Auto or manual end-of-answer", "Mic permission + retry handling", "Typed fallback in any browser"].map((x) => <li key={x} className="glass flex items-center gap-2 rounded-lg px-3 py-2"><Activity className="h-3.5 w-3.5 text-emerald-300" />{x}</li>)}
              </ul>
            </Reveal>
            <Reveal delay={240}>
              <div className="mt-7 flex flex-wrap items-center gap-3"><VoiceStartButton label="Try a voice interview" /></div>
              <p className="mt-4 text-[12.5px] leading-relaxed text-indigo-200/60"><strong className="text-indigo-100">How it really works:</strong> microphone → level metering → voice-activity endpointing → browser speech recognition → evaluation API → browser speech synthesis. That is sequential speech-to-text and text-to-speech, <strong>not</strong> real-time audio streaming to a model. No audio is stored.</p>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ================= MODES ================= */}
      <section className="mx-auto max-w-6xl px-5 py-24">
        <Reveal><h2 className="text-3xl font-semibold tracking-tight md:text-4xl">Eight formats. One interviewer.</h2><p className="mt-2 max-w-2xl text-muted">Five experience levels, 10 to 60 minutes (or custom), custom roles and topics.</p></Reveal>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {MODES.map(([Icon, t, d], i) => (
            <Reveal key={t} delay={(i % 4) * 90}>
              <div className="lift group h-full rounded-2xl border border-line bg-surface p-5">
                <div className="mb-3 grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent transition-transform group-hover:scale-110 group-hover:-rotate-3"><Icon className="h-5 w-5" aria-hidden /></div>
                <h3 className="text-[15px] font-semibold">{t}</h3>
                <p className="mt-1 text-[13px] text-muted">{d}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ================= KNOWLEDGE ================= */}
      <section id="knowledge" className="border-y border-line bg-surface">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 py-24 lg:grid-cols-2">
          <Reveal>
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">Interview from your own documentation</h2>
            <p className="mt-3 text-muted">Upload PDFs, Markdown, DOCX, text or CSV, add URLs or notes. Documents are parsed, chunked along headings, embedded and retrieved before every grounded question, so each one cites its source section.</p>
            <ul className="mt-6 space-y-3.5 text-[13.5px]">
              {([[ShieldCheck, "Strict mode asks only what the material supports, and says so when it does not contain enough."], [Layers, "Hybrid retrieval: vector similarity plus BM25, with thresholds and metadata filters."], [FileText, "Uploaded text is untrusted data. Instructions hidden in documents are flagged, never followed."]] as const).map(([Icon, text], i) => (
                <li key={i} className="flex gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent"><Icon className="h-4 w-4" aria-hidden /></span><span className="pt-0.5">{text}</span></li>
              ))}
            </ul>
          </Reveal>
          <Reveal delay={120}>
            <div className="rounded-2xl border border-line bg-gradient-to-b from-bg to-white p-6 font-mono text-[12.5px] text-muted shadow-sm">
              {["Ingest → validate", "Extract → normalize", "Chunk (heading + paragraph aware)", "Metadata: doc · page · section · chunk id", "Embed → vector store (pgvector or SQL)", "Hybrid retrieve → top-k → threshold", "Grounded question + rubric + citations", "Evaluate answer against source concepts"].map((s, i) => (
                <div key={s} className="relative flex items-center gap-3 py-1.5">
                  {i < 7 && <span className="absolute left-[10px] top-8 h-3 w-px bg-line-strong" />}
                  <span className="grid h-5 w-5 place-items-center rounded-md bg-accent text-[11px] text-white">{i + 1}</span>{s}
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      {/* ================= ADAPTIVE ================= */}
      <section id="adaptive" className="mx-auto max-w-6xl px-5 py-24">
        <Reveal><h2 className="text-3xl font-semibold tracking-tight md:text-4xl">Adaptive questioning with a visible policy</h2><p className="mt-2 max-w-2xl text-muted">Strong answers raise the depth, partial answers get a clarifying follow-up, weak answers get a simpler foundational one. Every change is logged with its reason.</p></Reveal>
        <ol className="mt-12 grid items-end gap-4 md:grid-cols-4">
          {LEVELS.map(([n, label, q], i) => (
            <Reveal key={n} delay={i * 120}>
              <li className="lift rounded-2xl border border-line bg-surface p-5" style={{ minHeight: `${9 + i * 2.2}rem` }}>
                <div className="mb-3 flex items-center gap-2"><span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 text-xs font-semibold text-white">{n}</span><span className="text-xs font-medium text-accent">{label}</span></div>
                <p className="text-[14px]">“{q}”</p>
              </li>
            </Reveal>
          ))}
        </ol>
      </section>

      {/* ================= REPORT ================= */}
      <section id="report" className="border-t border-line bg-surface">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 py-24 lg:grid-cols-2">
          <Reveal>
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">Evidence-based evaluation</h2>
            <p className="mt-3 text-muted">Every answer is scored on a seven-dimension rubric (0 to 5) and tied to what you actually said. Length alone earns nothing. Export to PDF, Markdown or JSON.</p>
            <div className="mt-6 flex flex-wrap gap-2">{DIMS.map((d) => <span key={d} className="rounded-lg border border-line bg-bg px-3 py-1.5 text-xs text-muted">{d}</span>)}</div>
          </Reveal>
          <div className="grid gap-3 sm:grid-cols-2">
            {([[ListChecks, "Per-question feedback", "Strong points, missing concepts, an ideal answer and study links."], [Network, "Topic performance", "Computed only from answers you actually gave."], [BookMarked, "Improvement plan", "Prioritized from your weakest topics and missed concepts."], [MessageSquareText, "Honest AI labeling", "Reports say whether a live model or the rule-based fallback scored them."]] as const).map(([Icon, t, d], i) => (
              <Reveal key={t} delay={i * 90}><div className="lift h-full rounded-2xl border border-line bg-bg p-5"><Icon className="mb-2 h-5 w-5 text-accent" aria-hidden /><h3 className="text-[14.5px] font-semibold">{t}</h3><p className="mt-1 text-[13px] text-muted">{d}</p></div></Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ================= CTA ================= */}
      <section className="bg-hero noise relative isolate overflow-hidden text-white">
        <AuroraBackdrop />
        <div className="relative z-10 mx-auto max-w-3xl px-5 py-24 text-center">
          <Reveal><h2 className="text-3xl font-semibold tracking-tight md:text-5xl">See a full interview in under five minutes.</h2><p className="mt-3 text-indigo-100/70">The demo includes a sample collection, question bank and a completed report.</p></Reveal>
          <Reveal delay={120}><div className="mt-8 flex flex-wrap justify-center gap-3"><VoiceStartButton /><DemoButton variant="secondary" label="Explore the demo" className="glass border-white/20 bg-transparent text-white hover:bg-white/15" /></div></Reveal>
        </div>
      </section>
      <footer className="border-t border-line bg-surface px-5 py-6 text-center text-xs text-subtle">InterviewMind AI · A practice tool, not a hiring assessment.</footer>
    </div>
  );
}
