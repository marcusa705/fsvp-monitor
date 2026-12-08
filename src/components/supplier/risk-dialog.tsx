"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Gauge, Loader2, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { RiskGauge } from "@/components/charts";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";
import type { RiskBreakdown } from "@core/risk-scoring.ts";

/** "Why did this supplier get this score?" — every point is attributed to a factor. */
export function RiskDialog({ supplierId, breakdown }: { supplierId: string; breakdown: RiskBreakdown | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function recompute() {
    setBusy(true); setError(null);
    const r = await api(`/api/suppliers/${supplierId}/risk`, { method: "POST" });
    setBusy(false);
    if (!r.ok) setError(r.error.message); else router.refresh();
  }
  return (
    <Dialog>
      <DialogTrigger asChild><Button variant="outline"><Gauge /> Risk breakdown</Button></DialogTrigger>
      <DialogContent title="Supplier risk score" description="Deterministic score (0–100, higher is riskier). Weights: FDA enforcement 40%, product risk 25%, audit standing 20%, document freshness 15%.">
        {!breakdown ? <p className="text-sm text-muted-foreground">Not scored yet.</p> : (
          <div className="space-y-5">
            <RiskGauge score={breakdown.score} tier={breakdown.tier} />
            {breakdown.overrides.length ? (
              <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <p className="font-medium">Minimum score applied</p>
                <ul className="list-disc pl-5">{breakdown.overrides.map((o) => <li key={o.label}>{o.label} → at least {o.floor}</li>)}</ul>
                <p className="mt-1 text-xs">Weighted score before floors: {breakdown.weightedScore}</p>
              </div>
            ) : null}
            {breakdown.components.map((c) => (
              <div key={c.key}>
                <div className="mb-1 flex justify-between text-sm"><span className="font-medium">{c.label} <span className="text-xs text-muted-foreground">({Math.round(c.weight * 100)}%)</span></span><span className="tabular-nums">{c.points.toFixed(1)} pts</span></div>
                <Progress value={c.risk * 100} className="[&>div]:bg-slate-700" tone="navy" />
                <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                  {c.factors.map((f) => <li key={f.label} className="flex justify-between gap-2"><span>{f.label}{f.detail ? <span className="text-muted-foreground"> — {f.detail}</span> : null}</span><span className="tabular-nums">+{f.points.toFixed(1)}</span></li>)}
                  {!c.factors.length ? <li className="text-compliant">No risk contribution</li> : null}
                </ul>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">Algorithm {breakdown.algorithmVersion} · computed {new Date(breakdown.computedAt).toLocaleString()}</p>
          </div>
        )}
        {error ? <ErrorNote className="mt-3" message={error} /> : null}
        <div className="mt-4 flex justify-end"><Button variant="outline" onClick={recompute} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Recalculate now</Button></div>
      </DialogContent>
    </Dialog>
  );
}
