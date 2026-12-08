import { cn } from "@/lib/utils";

export function Progress({ value, className, tone = "auto" }: { value: number; className?: string; tone?: "auto" | "navy" }) {
  const color = tone === "navy" ? "bg-navy" : value >= 80 ? "bg-compliant" : value >= 50 ? "bg-expiring" : "bg-alert";
  return (
    <div className={cn("h-2 w-full overflow-hidden rounded-full bg-slate-100", className)} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}
