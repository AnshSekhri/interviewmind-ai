"use client";

import { Mic } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { hasToken, post } from "@/lib/api";
import { cn } from "@/lib/utils";

/** One click: guest account + sample content + a 10-minute adaptive AI/ML interview in voice mode. */
export function VoiceStartButton({ className, label = "Start a voice interview", minutes = 10 }: { className?: string; label?: string; minutes?: number }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="lg"
      variant="primary"
      loading={busy}
      className={cn("glow-btn bg-gradient-to-r from-indigo-500 to-violet-500 hover:from-indigo-400 hover:to-violet-400", className)}
      onClick={async () => {
        if (!hasToken()) return router.push("/signup?next=/interview/new");
        setBusy(true);
        try {
          await post("/api/demo/bootstrap");
          const s = await post<{ id: string }>("/api/interviews", {
            role: "AI Engineer", experience_level: "mid_level", duration_minutes: minutes, format: "ai_ml", difficulty: "adaptive",
            topics: [], mode: "voice", silence_seconds: 2, auto_endpoint: true,
          });
          router.push(`/interview/${s.id}`);
        } catch (e) {
          toast((e as Error).message, "error");
          setBusy(false);
        }
      }}
    >
      <Mic className="h-4 w-4" aria-hidden />
      {label}
    </Button>
  );
}
