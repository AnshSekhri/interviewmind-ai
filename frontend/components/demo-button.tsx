"use client";

import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { hasToken, post } from "@/lib/api";
import { useToast } from "@/components/toast";

/** Creates a guest account (no signup) and bootstraps the sample collection, question bank and sample report. */
export function DemoButton({ size = "lg", variant = "primary", label = "Try the demo", className }: { size?: "md" | "lg"; variant?: "primary" | "secondary"; label?: string; className?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size={size}
      variant={variant}
      className={className}
      loading={busy}
      onClick={async () => {
        if (!hasToken()) return router.push("/signup?next=/dashboard");
        setBusy(true);
        try {
          await post("/api/demo/bootstrap");
          router.push("/dashboard?demo=1");
        } catch (e) {
          toast((e as Error).message, "error");
          setBusy(false);
        }
      }}
    >
      {label}
      <ArrowRight className="h-4 w-4" aria-hidden />
    </Button>
  );
}
