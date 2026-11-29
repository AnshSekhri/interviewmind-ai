"use client";

import { BookOpen, BrainCircuit, History, LayoutDashboard, ListChecks, LogOut, PlayCircle, Library, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui";
import { get, hasToken, signOut } from "@/lib/api";
import type { AiStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/interview/new", label: "New interview", icon: PlayCircle },
  { href: "/knowledge", label: "Knowledge base", icon: Library },
  { href: "/questions", label: "Question bank", icon: BookOpen },
  { href: "/practice", label: "MCQ practice", icon: ListChecks },
  { href: "/history", label: "History", icon: History },
];

export function Logo({ className, plain }: { className?: string; plain?: boolean }) {
  const inner = (
    <>
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-sm shadow-indigo-500/40">
        <BrainCircuit className="h-4 w-4" aria-hidden />
      </span>
      InterviewMind <span className="text-subtle font-normal">AI</span>
    </>
  );
  const cls = cn("flex items-center gap-2 font-semibold tracking-tight", className);
  return plain ? <div className={cls}>{inner}</div> : <Link href="/" className={cls}>{inner}</Link>;
}

export function AiModeBadge({ ai }: { ai: AiStatus | null }) {
  if (!ai) return null;
  return ai.mode === "gemini" ? (
    <Badge tone="good" title={`Model: ${ai.model}`}>
      Live AI · Gemini
    </Badge>
  ) : (
    <Badge tone="warn" title={ai.label}>
      Mock AI mode
    </Badge>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [apiDown, setApiDown] = useState(false);

  const [me, setMe] = useState<{ email: string; name: string } | null>(null);
  const [authed, setAuthed] = useState(false);

  // Sign-in wall: every app page requires an account.
  useEffect(() => {
    if (!hasToken()) {
      router.replace(`/login?next=${encodeURIComponent(path)}`);
      return;
    }
    setAuthed(true);
    get<{ ai: AiStatus }>("/api/health").then((h) => setAi(h.ai)).catch(() => setApiDown(true));
    get<{ email: string; name: string }>("/api/auth/me").then(setMe).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Focus lock: while an interview is running, every other page redirects back to it.
  useEffect(() => {
    const active = window.localStorage.getItem("im_active");
    if (active && path !== `/interview/${active}`) router.replace(`/interview/${active}`);
  }, [path, router]);

  if (!authed) return <div className="grid min-h-screen place-items-center text-sm text-muted">Loading…</div>;

  const immersive = /^\/interview\/(?!new)[^/]+$/.test(path);
  if (immersive) return <>{children}</>; // the live room uses the whole viewport

  return (
    <div className="app-bg flex min-h-screen">
      <aside className={cn("fixed inset-y-0 left-0 z-40 w-60 border-r border-line bg-surface p-4 transition-transform md:static md:translate-x-0", open ? "translate-x-0" : "-translate-x-full")}>
        <div className="mb-6 flex items-center justify-between">
          <Logo />
          <button className="md:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
            <X className="h-4 w-4" />
          </button>
        </div>
        <nav className="space-y-0.5" aria-label="Main">
          {NAV.map((n) => {
            const active = path === n.href || (n.href !== "/dashboard" && n.href !== "/interview/new" && path.startsWith(n.href));
            return (
              <Link
                key={n.href}
                href={n.href}
                onClick={() => setOpen(false)}
                aria-current={active ? "page" : undefined}
                className={cn("flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] font-medium", active ? "bg-accent-soft text-accent" : "text-muted hover:bg-black/5 hover:text-ink")}
              >
                <n.icon className="h-4 w-4" aria-hidden />
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="absolute inset-x-4 bottom-4 space-y-2 text-xs text-subtle">
          {me && (
            <div className="mb-2 rounded-lg border border-line p-2.5">
              <div className="truncate text-[13px] font-medium text-ink">{me.name}</div>
              <div className="truncate">{me.email}</div>
              <button onClick={() => { signOut(); router.replace("/login"); }} className="mt-1.5 inline-flex items-center gap-1.5 font-medium text-accent hover:underline"><LogOut className="h-3.5 w-3.5" />Sign out</button>
            </div>
          )}
          <AiModeBadge ai={ai} />
          {ai?.mode === "mock" && <p>No Gemini key configured: questions come from the curated bank and answers are scored by a deterministic rubric, not a language model.</p>}
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/20 md:hidden" onClick={() => setOpen(false)} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3 md:hidden">
          <button onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <Logo />
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8 md:px-8">
          {apiDown && (
            <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-bad" role="alert">
              Cannot reach the API server. Start the backend (<code className="font-mono">uvicorn app.main:app</code>) or check NEXT_PUBLIC_API_URL.
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
