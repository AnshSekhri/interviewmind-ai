"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Fades/slides children in when they scroll into view. */
export function Reveal({ children, delay = 0, className }: { children: React.ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className={cn("reveal", shown && "in", className)} style={{ ["--d" as string]: `${delay}ms` }}>
      {children}
    </div>
  );
}

/** Deterministic pseudo-random so server and client render the same mesh. */
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

/** Animated "neural mesh" background: drifting nodes joined by faint lines, pulsing at random. */
export function NeuralMesh({ className }: { className?: string }) {
  const { nodes, edges } = useMemo(() => {
    const r = rng(7);
    const nodes = Array.from({ length: 46 }, (_, i) => ({ id: i, x: r() * 1200, y: r() * 600, d: r() * 5, s: 1.5 + r() * 2.5 }));
    const edges: [number, number][] = [];
    nodes.forEach((a, i) =>
      nodes.slice(i + 1).forEach((b, j) => {
        if (Math.hypot(a.x - b.x, a.y - b.y) < 190) edges.push([i, i + 1 + j]);
      }),
    );
    return { nodes, edges };
  }, []);
  return (
    <svg className={cn("pointer-events-none absolute inset-0 h-full w-full", className)} viewBox="0 0 1200 600" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id="mesh-g" x1="0" x2="1">
          <stop offset="0" stopColor="#818cf8" />
          <stop offset="1" stopColor="#c084fc" />
        </linearGradient>
      </defs>
      {edges.map(([a, b], i) => (
        <line key={i} x1={nodes[a].x} y1={nodes[a].y} x2={nodes[b].x} y2={nodes[b].y} stroke="url(#mesh-g)" strokeOpacity="0.22" strokeWidth="1" className={i % 4 === 0 ? "flow-line" : undefined} />
      ))}
      {nodes.map((n) => (
        <circle key={n.id} cx={n.x} cy={n.y} r={n.s} fill="#c7d2fe" opacity="0.8">
          <animate attributeName="opacity" values="0.25;0.95;0.25" dur={`${3 + n.d}s`} begin={`${n.d}s`} repeatCount="indefinite" />
        </circle>
      ))}
    </svg>
  );
}

export function AuroraBackdrop({ className }: { className?: string }) {
  return (
    <div className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)} aria-hidden>
      <div className="orb -left-24 -top-20 h-[26rem] w-[26rem] bg-indigo-500/70" />
      <div className="orb -right-24 top-10 h-[24rem] w-[24rem] bg-fuchsia-500/50" style={{ animationDelay: "-5s" }} />
      <div className="orb bottom-[-8rem] left-1/3 h-[22rem] w-[22rem] bg-sky-500/40" style={{ animationDelay: "-9s" }} />
      <div className="grid-lines absolute inset-0" />
    </div>
  );
}

/** Animated equalizer bars. `level` (0-1) makes them react to a live signal; otherwise they idle-animate. */
export function Equalizer({ bars = 28, level, className, color = "bg-indigo-300" }: { bars?: number; level?: number[]; className?: string; color?: string }) {
  return (
    <div className={cn("flex h-12 items-end gap-[3px]", className)} aria-hidden>
      {Array.from({ length: bars }).map((_, i) =>
        level ? (
          <span key={i} className={cn("w-full rounded-full transition-[height] duration-100", color)} style={{ height: `${Math.max(8, (level[i % level.length] ?? 0) * 100)}%` }} />
        ) : (
          <span key={i} className={cn("bar w-full rounded-full", color)} style={{ animationDelay: `${(i * 83) % 1100}ms`, animationDuration: `${0.8 + ((i * 37) % 60) / 100}s`, height: "100%" }} />
        ),
      )}
    </div>
  );
}

/** Types text out character by character (loops through phrases). */
export function Typewriter({ phrases, className }: { phrases: string[]; className?: string }) {
  const [i, setI] = useState(0);
  const [n, setN] = useState(0);
  useEffect(() => {
    const full = phrases[i];
    const t = setTimeout(() => {
      if (n < full.length) setN(n + 1);
      else setTimeout(() => { setN(0); setI((i + 1) % phrases.length); }, 2200);
    }, n < full.length ? 28 : 0);
    return () => clearTimeout(t);
  }, [n, i, phrases]);
  return <span className={cn("caret", className)}>{phrases[i].slice(0, n)}</span>;
}
