"use client";

import { History as HistoryIcon, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, EmptyState, PageHeader, Spinner } from "@/components/ui";
import { del, get } from "@/lib/api";
import type { Summary } from "@/lib/types";
import { formatDate, prettyLevel, scoreTone } from "@/lib/utils";

export default function HistoryPage() {
  const [rows, setRows] = useState<Summary[] | null>(null);
  const toast = useToast();
  useEffect(() => {
    get<{ interviews: Summary[] }>("/api/interviews").then((r) => setRows(r.interviews)).catch((e) => toast(e.message, "error"));
  }, [toast]);

  async function remove(id: string) {
    if (!window.confirm("Delete this interview and its report? This cannot be undone.")) return;
    try {
      await del(`/api/interviews/${id}`);
      setRows((p) => p?.filter((r) => r.id !== id) ?? p);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  if (!rows) return <Spinner />;
  return (
    <div className="animate-in">
      <PageHeader title="Interview history" description="Every session you have run, with its score and status." />
      <Card>
        {rows.length === 0 ? (
          <EmptyState icon={<HistoryIcon className="h-8 w-8" />} title="No interviews yet" body="Completed and in-progress sessions will be listed here." action={<Link href="/interview/new"><Button variant="primary" size="sm">Start an interview</Button></Link>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line text-xs uppercase tracking-wide text-subtle">
                <tr>{["Date", "Role", "Duration", "Score", "Topics", "Status", ""].map((h) => <th key={h} scope="col" className="px-4 py-3 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((s) => (
                  <tr key={s.id} className="hover:bg-bg">
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDate(s.created_at)}</td>
                    <td className="px-4 py-3"><Link className="font-medium hover:text-accent" href={s.status === "COMPLETED" ? `/report/${s.id}` : `/interview/${s.id}`}>{s.role}</Link><div className="text-xs text-subtle">{prettyLevel(s.experience_level)} · {s.format} · {s.mode}{s.is_sample ? " · sample" : ""}</div></td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{Math.round(s.elapsed_seconds / 60)} / {Math.round(s.duration_seconds / 60)} min</td>
                    <td className="px-4 py-3">{s.score != null ? <Badge tone={scoreTone(s.score)}>{s.score.toFixed(0)}</Badge> : <span className="text-subtle">—</span>}</td>
                    <td className="max-w-[240px] px-4 py-3 text-muted">{s.topics.slice(0, 3).join(", ") || "—"}{s.topics.length > 3 ? ` +${s.topics.length - 3}` : ""}</td>
                    <td className="px-4 py-3"><StatusBadge status={s.status} reason={s.completion_reason} /></td>
                    <td className="px-4 py-3 text-right"><button onClick={() => remove(s.id)} className="text-subtle hover:text-bad" aria-label={`Delete interview ${s.role}`}><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
