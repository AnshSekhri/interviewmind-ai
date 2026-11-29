"use client";

import { AlertTriangle, FileText, Globe, Library, Plus, Search, Sparkles, StickyNote, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, Notice, PageHeader, Select, Spinner, Tabs, Textarea } from "@/components/ui";
import { del, get, post, upload } from "@/lib/api";
import type { BankQuestion, Chunk, Collection, DocumentRow, RetrievedChunk } from "@/lib/types";
import { cn } from "@/lib/utils";

const fmtSize = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function StatusPill({ d }: { d: DocumentRow }) {
  if (d.status === "ready") return <Badge tone="good">Ready · {d.chunk_count} chunks</Badge>;
  if (d.status === "failed") return <Badge tone="bad" title={d.error ?? ""}>Failed</Badge>;
  return <Badge tone="accent"><Spinner className="h-3 w-3 text-accent" />{d.status === "queued" ? "Queued" : "Processing"}</Badge>;
}

export default function KnowledgePage() {
  const toast = useToast();
  const [cols, setCols] = useState<Collection[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [tab, setTab] = useState<"docs" | "retrieve" | "generate">("docs");
  const [newName, setNewName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [chunkSize, setChunkSize] = useState(900);
  const [overlap, setOverlap] = useState(120);
  const [note, setNote] = useState({ title: "", text: "" });
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ doc: DocumentRow; chunks: Chunk[]; total: number } | null>(null);

  const loadCols = useCallback(async () => {
    const r = await get<{ collections: Collection[] }>("/api/knowledge/collections");
    setCols(r.collections);
    setSel((cur) => cur ?? r.collections[0]?.id ?? null);
  }, []);
  const loadDocs = useCallback(async (cid: string) => {
    const r = await get<{ documents: DocumentRow[] }>(`/api/knowledge/documents?collection_id=${cid}`);
    setDocs(r.documents);
    return r.documents;
  }, []);

  useEffect(() => { loadCols().catch((e) => toast(e.message, "error")); }, [loadCols, toast]);
  useEffect(() => { if (sel) void loadDocs(sel); else setDocs([]); }, [sel, loadDocs]);

  // poll while any document is still processing
  useEffect(() => {
    if (!sel || !docs.some((d) => d.status === "queued" || d.status === "processing")) return;
    const t = setInterval(async () => { const d = await loadDocs(sel); if (!d.some((x) => x.status === "queued" || x.status === "processing")) void loadCols(); }, 1200);
    return () => clearInterval(t);
  }, [docs, sel, loadDocs, loadCols]);

  const current = cols?.find((c) => c.id === sel) ?? null;

  async function createCollection(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const c = await post<Collection>("/api/knowledge/collections", { name: newName.trim() });
      setNewName("");
      await loadCols();
      setSel(c.id);
    } catch (e2) { toast((e2 as Error).message, "error"); }
  }

  async function removeCollection(c: Collection) {
    if (!window.confirm(`Delete “${c.name}” and all its documents?`)) return;
    await del(`/api/knowledge/collections/${c.id}`).catch((e) => toast(e.message, "error"));
    setSel(null);
    await loadCols();
    setSel((await get<{ collections: Collection[] }>("/api/knowledge/collections")).collections[0]?.id ?? null);
  }

  async function uploadFiles(files: FileList | File[]) {
    if (!sel) return toast("Create or select a collection first.", "warn");
    for (const f of Array.from(files)) {
      const form = new FormData();
      form.set("collection_id", sel);
      form.set("file", f);
      form.set("chunk_size", String(chunkSize));
      form.set("chunk_overlap", String(overlap));
      try { await upload("/api/knowledge/upload", form); } catch (e) { toast(`${f.name}: ${(e as Error).message}`, "error"); }
    }
    await loadDocs(sel);
  }

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!sel) return;
    setBusy("note");
    try { await post("/api/knowledge/note", { collection_id: sel, ...note }); setNote({ title: "", text: "" }); await loadDocs(sel); await loadCols(); toast("Note added.", "success"); }
    catch (e2) { toast((e2 as Error).message, "error"); } finally { setBusy(null); }
  }

  async function addUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!sel) return;
    setBusy("url");
    try { await post("/api/knowledge/url", { collection_id: sel, url }); setUrl(""); await loadDocs(sel); await loadCols(); toast("Page added.", "success"); }
    catch (e2) { toast((e2 as Error).message, "error"); } finally { setBusy(null); }
  }

  async function removeDoc(d: DocumentRow) {
    await del(`/api/knowledge/documents/${d.id}`).catch((e) => toast(e.message, "error"));
    if (sel) { await loadDocs(sel); await loadCols(); }
  }

  async function openPreview(d: DocumentRow) {
    const r = await get<{ total: number; chunks: Chunk[] }>(`/api/knowledge/documents/${d.id}/chunks?limit=60`);
    setPreview({ doc: d, chunks: r.chunks, total: r.total });
  }

  if (!cols) return <Spinner />;
  return (
    <div className="animate-in">
      <PageHeader title="Knowledge base" description="Upload documentation, test retrieval, and generate grounded questions. Documents are treated as untrusted data and never executed as instructions." />
      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <div className="space-y-3">
          <Card>
            <div className="border-b border-line px-4 py-3 text-[13px] font-medium">Collections</div>
            {cols.length === 0 ? <p className="p-4 text-[13px] text-muted">Create your first collection below.</p> : (
              <ul className="p-1.5">{cols.map((c) => (
                <li key={c.id}>
                  <button onClick={() => setSel(c.id)} className={cn("w-full rounded-lg px-3 py-2 text-left text-[13px]", sel === c.id ? "bg-accent-soft text-accent" : "hover:bg-bg")}>
                    <div className="flex items-center justify-between gap-2"><span className="truncate font-medium">{c.name}</span>{c.is_sample && <Badge tone="accent">Sample</Badge>}</div>
                    <div className="text-xs text-subtle">{c.document_count} docs · {c.chunk_count} chunks</div>
                  </button>
                </li>
              ))}</ul>
            )}
            <form onSubmit={createCollection} className="flex gap-2 border-t border-line p-3">
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New collection" aria-label="New collection name" maxLength={200} />
              <Button type="submit" size="icon" variant="secondary" aria-label="Create collection"><Plus className="h-4 w-4" /></Button>
            </form>
          </Card>
        </div>

        {!current ? (
          <Card><EmptyState icon={<Library className="h-8 w-8" />} title="No collection selected" body="Create a collection to start uploading documents." /></Card>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Tabs value={tab} onChange={setTab} items={[{ id: "docs", label: "Documents" }, { id: "retrieve", label: "Retrieval test" }, { id: "generate", label: "Generate questions" }]} />
              <Button size="sm" variant="danger" onClick={() => removeCollection(current)}><Trash2 className="h-3.5 w-3.5" />Delete collection</Button>
            </div>

            {tab === "docs" && (
              <>
                <Card
                  className={cn("border-2 border-dashed p-6 text-center transition-colors", drag ? "border-accent bg-accent-soft" : "border-line-strong")}
                  onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(e) => { e.preventDefault(); setDrag(false); void uploadFiles(e.dataTransfer.files); }}
                >
                  <Upload className="mx-auto mb-2 h-6 w-6 text-subtle" aria-hidden />
                  <p className="text-sm font-medium">Drop files here, or <button className="text-accent underline" onClick={() => fileRef.current?.click()}>browse</button></p>
                  <p className="mt-1 text-xs text-subtle">PDF, TXT, Markdown, DOCX, CSV · up to 10 MB each</p>
                  <input ref={fileRef} type="file" multiple hidden accept=".pdf,.txt,.md,.markdown,.docx,.csv" onChange={(e) => e.target.files && uploadFiles(e.target.files)} />
                  <div className="mx-auto mt-4 grid max-w-md grid-cols-2 gap-3 text-left">
                    <Field label={`Chunk size: ${chunkSize} chars`}><input type="range" min={300} max={2000} step={50} value={chunkSize} onChange={(e) => setChunkSize(Number(e.target.value))} className="w-full accent-[#4338ca]" aria-label="Chunk size" /></Field>
                    <Field label={`Overlap: ${overlap} chars`}><input type="range" min={0} max={400} step={20} value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} className="w-full accent-[#4338ca]" aria-label="Chunk overlap" /></Field>
                  </div>
                </Card>

                <div className="grid gap-4 md:grid-cols-2">
                  <Card>
                    <CardHeader title="Add a note" description="Interview prep material, job descriptions, specs." />
                    <form onSubmit={addNote} className="space-y-3 p-4">
                      <Input value={note.title} onChange={(e) => setNote({ ...note, title: e.target.value })} placeholder="Title" required maxLength={200} aria-label="Note title" />
                      <Textarea value={note.text} onChange={(e) => setNote({ ...note, text: e.target.value })} placeholder="Paste text or Markdown (min 20 characters)…" required minLength={20} aria-label="Note text" />
                      <Button type="submit" loading={busy === "note"}><StickyNote className="h-4 w-4" />Add note</Button>
                    </form>
                  </Card>
                  <Card>
                    <CardHeader title="Add a documentation URL" description="Public pages only (HTML or plain text)." />
                    <form onSubmit={addUrl} className="space-y-3 p-4">
                      <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.example.com/guide" type="url" required aria-label="Documentation URL" />
                      <Button type="submit" loading={busy === "url"}><Globe className="h-4 w-4" />Fetch and index</Button>
                      <p className="text-xs text-subtle">Private, local and internal addresses are blocked.</p>
                    </form>
                  </Card>
                </div>

                <Card>
                  <CardHeader title={`Documents in ${current.name}`} />
                  {docs.length === 0 ? <EmptyState icon={<FileText className="h-8 w-8" />} title="No documents yet" body="Upload a file, add a note, or fetch a URL." /> : (
                    <ul className="divide-y divide-line">{docs.map((d) => (
                      <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-medium">{d.filename}</div>
                          <div className="text-xs text-subtle">{d.file_type.toUpperCase()} · {fmtSize(d.size_bytes)}{d.page_count ? ` · ${d.page_count} pages` : ""}{d.embedding_model ? ` · ${d.embedding_model}` : ""}</div>
                          {d.error && <div className="mt-1 flex items-center gap-1 text-xs text-bad"><AlertTriangle className="h-3 w-3" />{d.error}</div>}
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusPill d={d} />
                          {d.status === "ready" && <Button size="sm" variant="ghost" onClick={() => openPreview(d)}>Preview chunks</Button>}
                          <button onClick={() => removeDoc(d)} className="text-subtle hover:text-bad" aria-label={`Delete ${d.filename}`}><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </li>
                    ))}</ul>
                  )}
                </Card>
              </>
            )}
            {tab === "retrieve" && <RetrievalTester collection={current} />}
            {tab === "generate" && <Generator collection={current} />}
          </div>
        )}
      </div>

      {preview && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-label="Chunk preview">
          <Card className="flex max-h-[85vh] w-full max-w-3xl flex-col shadow-xl">
            <CardHeader title={preview.doc.filename} description={`${preview.total} chunks · showing the first ${preview.chunks.length}`} action={<Button size="sm" onClick={() => setPreview(null)}>Close</Button>} />
            <div className="space-y-3 overflow-auto p-4">
              {preview.chunks.map((c) => (
                <div key={c.id} className="rounded-lg border border-line p-3">
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-subtle">
                    <Badge>#{c.index}</Badge><Badge tone="accent">{c.metadata.section}</Badge>{c.metadata.page ? <Badge>p.{c.metadata.page}</Badge> : null}<span>{c.metadata.char_count} chars</span><span className="font-mono">{c.id.slice(0, 8)}</span>
                    {c.metadata.suspicious && <Badge tone="warn">Contains instruction-like text. Treated as data only.</Badge>}
                  </div>
                  <p className="whitespace-pre-wrap text-[13px]">{c.text}</p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

function RetrievalTester({ collection }: { collection: Collection }) {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [mode, setMode] = useState("hybrid");
  const [k, setK] = useState(5);
  const [thr, setThr] = useState(0.12);
  const [res, setRes] = useState<RetrievedChunk[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try { const r = await post<{ results: RetrievedChunk[] }>("/api/knowledge/retrieve", { query: q, collection_ids: [collection.id], top_k: k, threshold: thr, mode }); setRes(r.results); }
    catch (e2) { toast((e2 as Error).message, "error"); } finally { setBusy(false); }
  }
  return (
    <Card>
      <CardHeader title="Retrieval test" description="Run the same retrieval the interviewer uses and inspect scores and sources." />
      <form onSubmit={run} className="space-y-4 p-5">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. How should documents be chunked?" required minLength={2} aria-label="Retrieval query" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Mode"><Select value={mode} onChange={(e) => setMode(e.target.value)}><option value="hybrid">Hybrid (vector + BM25)</option><option value="semantic">Semantic only</option><option value="keyword">Keyword only</option></Select></Field>
          <Field label={`Top-K: ${k}`}><input type="range" min={1} max={10} value={k} onChange={(e) => setK(Number(e.target.value))} className="w-full accent-[#4338ca]" aria-label="Top K" /></Field>
          <Field label={`Min score: ${thr.toFixed(2)}`}><input type="range" min={0} max={0.8} step={0.02} value={thr} onChange={(e) => setThr(Number(e.target.value))} className="w-full accent-[#4338ca]" aria-label="Similarity threshold" /></Field>
        </div>
        <Button type="submit" variant="primary" loading={busy}><Search className="h-4 w-4" />Retrieve</Button>
      </form>
      {res && (
        <div className="space-y-3 border-t border-line p-5">
          {res.length === 0 ? <Notice tone="warn">Nothing passed the threshold. The interviewer treats this as “the material does not cover it”.</Notice> : res.map((r, i) => (
            <div key={r.chunk_id} className="rounded-lg border border-line p-3">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs"><Badge tone="accent">#{i + 1} · score {r.score.toFixed(2)}</Badge><Badge>semantic {r.semantic.toFixed(2)}</Badge><Badge>keyword {r.keyword.toFixed(2)}</Badge><span className="text-subtle">{r.location}</span>{r.suspicious && <Badge tone="warn">instruction-like text</Badge>}</div>
              <p className="whitespace-pre-wrap text-[13px] text-muted">{r.text.slice(0, 600)}{r.text.length > 600 ? "…" : ""}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function Generator({ collection }: { collection: Collection }) {
  const toast = useToast();
  const [topic, setTopic] = useState("");
  const [count, setCount] = useState(3);
  const [level, setLevel] = useState(2);
  const [qtype, setQtype] = useState("conceptual");
  const [out, setOut] = useState<BankQuestion[] | null>(null);
  const [meta, setMeta] = useState<{ note: string | null; disclaimer: string | null } | null>(null);
  const [saved, setSaved] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setSaved(new Set());
    try {
      const r = await post<{ questions: BankQuestion[]; note: string | null; disclaimer: string | null }>("/api/questions/generate", { collection_ids: [collection.id], topic, count, difficulty: level, question_type: qtype });
      setOut(r.questions);
      setMeta({ note: r.note, disclaimer: r.disclaimer });
    } catch (e2) { toast((e2 as Error).message, "error"); } finally { setBusy(false); }
  }

  async function save(q: BankQuestion, i: number) {
    const { question_text, topic: t, difficulty, question_type, source_document, source_section, sources, expected_concepts, evaluation_rubric, options, correct_ids, explanation } = q;
    try {
      await post("/api/questions", { question_text, topic: t, difficulty, question_type, source_document, source_section, sources, expected_concepts, evaluation_rubric, options, correct_ids, explanation, origin: "ai" });
      setSaved((p) => new Set(p).add(i));
    } catch (e) { toast((e as Error).message, "error"); }
  }

  return (
    <Card>
      <CardHeader title="Generate grounded questions" description="Questions are built from retrieved passages and cite their source. If the material is too thin, you will be told." />
      <form onSubmit={run} className="space-y-4 p-5">
        <Field label="Topic (optional)" hint="Leave empty to walk through the collection section by section."><Input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. hybrid retrieval" maxLength={120} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={`Count: ${count}`}><input type="range" min={1} max={8} value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-full accent-[#4338ca]" aria-label="Number of questions" /></Field>
          <Field label="Difficulty"><Select value={level} onChange={(e) => setLevel(Number(e.target.value))}><option value={1}>1 · Foundational</option><option value={2}>2 · Applied</option><option value={3}>3 · Advanced</option><option value={4}>4 · Expert</option></Select></Field>
          <Field label="Type"><Select value={qtype} onChange={(e) => setQtype(e.target.value)}><option value="conceptual">Conceptual</option><option value="mcq">Multiple choice</option><option value="documentation">Documentation</option></Select></Field>
        </div>
        <Button type="submit" variant="primary" loading={busy}><Sparkles className="h-4 w-4" />Generate</Button>
      </form>
      {out && (
        <div className="space-y-3 border-t border-line p-5">
          {meta?.disclaimer && <Notice tone="warn">{meta.disclaimer}</Notice>}
          {meta?.note && <Notice tone={out.length ? "neutral" : "warn"}>{meta.note}</Notice>}
          {out.map((q, i) => (
            <div key={i} className="rounded-lg border border-line p-4">
              <p className="text-[14px] font-medium">{q.question_text}</p>
              {q.options.length > 0 && <ul className="mt-2 space-y-1 text-[13px]">{q.options.map((o) => <li key={o.id} className={q.correct_ids.includes(o.id) ? "font-medium text-good" : "text-muted"}>{o.id.toUpperCase()}. {o.text}{q.correct_ids.includes(o.id) ? " ✓" : ""}</li>)}</ul>}
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs"><Badge tone="accent">{q.topic}</Badge><Badge>Level {q.difficulty}</Badge><Badge>{q.question_type}</Badge></div>
              {q.expected_concepts.length > 0 && <div className="mt-2 text-xs text-muted"><span className="font-medium text-ink">Expected concepts:</span> {q.expected_concepts.map((c) => c.slice(0, 140)).join(" · ")}</div>}
              {q.sources.map((s, j) => <div key={j} className="mt-2 rounded-md bg-bg p-2 text-xs text-muted"><span className="font-medium text-ink">{s.location}</span>: “{s.snippet?.slice(0, 200)}…”</div>)}
              <div className="mt-3"><Button size="sm" disabled={saved.has(i)} onClick={() => save(q, i)}>{saved.has(i) ? "Saved" : "Save to question bank"}</Button></div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
