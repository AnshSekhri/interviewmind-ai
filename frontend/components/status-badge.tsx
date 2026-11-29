import { Badge } from "@/components/ui";
import { prettyLevel } from "@/lib/utils";

export function StatusBadge({ status, reason }: { status: string; reason?: string | null }) {
  const label =
    status === "COMPLETED"
      ? reason === "time_up" ? "Completed · time up" : reason === "ended_early" ? "Ended early" : "Completed"
      : status === "WAITING_FOR_ANSWER" || status === "IN_PROGRESS" ? "In progress" : prettyLevel(status.toLowerCase());
  const tone = status === "COMPLETED" ? "good" : status === "CANCELLED" || status === "FAILED" ? "bad" : status === "READY" ? "neutral" : "accent";
  return <Badge tone={tone}>{label}</Badge>;
}
