"use client";

import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { cn } from "@/lib/utils";

type Tone = "info" | "success" | "warn" | "error";
type Toast = { id: number; tone: Tone; message: string };
const Ctx = createContext<{ push: (message: string, tone?: Tone) => void }>({ push: () => {} });

export function useToast() {
  return useContext(Ctx).push;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((message: string, tone: Tone = "info") => {
    const id = Date.now() + Math.random();
    setItems((p) => [...p.slice(-3), { id, tone, message }]);
    setTimeout(() => setItems((p) => p.filter((t) => t.id !== id)), tone === "error" ? 7000 : 4500);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  const icon = { info: Info, success: CheckCircle2, warn: AlertTriangle, error: AlertTriangle } as const;
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2" aria-live="polite">
        {items.map((t) => {
          const Icon = icon[t.tone];
          return (
            <div
              key={t.id}
              className={cn(
                "animate-in pointer-events-auto flex items-start gap-2 rounded-lg border bg-surface px-3 py-2.5 text-[13px] shadow-lg",
                t.tone === "error" && "border-red-200 text-bad",
                t.tone === "warn" && "border-amber-200 text-warn",
                t.tone === "success" && "border-green-200 text-good",
                t.tone === "info" && "border-line",
              )}
              role={t.tone === "error" ? "alert" : "status"}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span className="flex-1">{t.message}</span>
              <button onClick={() => setItems((p) => p.filter((x) => x.id !== t.id))} aria-label="Dismiss" className="text-subtle hover:text-ink">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}
