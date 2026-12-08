import type { FdaScorecard } from "@core/fda-scorecard.ts";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const TONE = { ok: "border-emerald-200 bg-emerald-50", warn: "border-amber-200 bg-amber-50", bad: "border-red-200 bg-red-50", none: "border-slate-200 bg-slate-50" };
const BAND = { ok: ["Green", "text-compliant"], warn: ["Yellow", "text-expiring"], bad: ["Red", "text-alert"] } as const;

/** Vettly 1's six-area FDA scorecard — same areas, tones and score. */
export function FdaScorecardGrid({ card }: { card: FdaScorecard }) {
  const [word, color] = BAND[card.band];
  return (
    <div>
      <div className="mb-3 flex items-baseline gap-3"><span className={cn("text-2xl font-bold", color)}>{card.score}% {word}</span><span className="text-sm text-muted-foreground">{card.verdict}</span></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {card.areas.map((a) => (
          <div key={a.key} className={cn("rounded-md border p-3", TONE[a.tone])}>
            <div className="text-xs text-slate-600">{a.label}</div>
            <div className="text-xl font-bold">{a.tone === "none" ? "–" : a.count}</div>
            <div className="text-xs text-slate-600">{a.tone === "none" ? (a.how === "manual" ? "Not checked yet" : "Needs FEI") : a.count ? `${a.recentCount} in 3 yrs · latest ${fmtDate(a.latestDate)}` : "None on file"}</div>
            {a.needsReview ? <div className="mt-1 text-xs font-medium text-expiring">Confirm match</div> : null}
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Score starts at 100%: serious finding −35, to review −15, not checked −5 per area. Above 80% green, 70–80% yellow, below 70% red.</p>
    </div>
  );
}
