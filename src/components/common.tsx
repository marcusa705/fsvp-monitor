import Link from "next/link";
import { AlertTriangle, CircleCheck, Clock, ShieldAlert } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import { label } from "@/lib/format";
import { cn } from "@/lib/utils";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description ? <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

const STATUS: Record<string, [Tone, string]> = {
  Compliant: ["green", "Compliant"], Action_Required: ["amber", "Action required"], High_Risk: ["red", "High risk"], Pending: ["neutral", "Pending"],
};
export const StatusBadge = ({ status }: { status: string }) => {
  const [tone, text] = STATUS[status] ?? ["neutral", label(status)];
  const Icon = tone === "green" ? CircleCheck : tone === "red" ? ShieldAlert : tone === "amber" ? AlertTriangle : Clock;
  return <Badge tone={tone}><Icon className="h-3 w-3" />{text}</Badge>;
};

const TIER: Record<string, Tone> = { Low: "green", Medium: "amber", High: "red", Critical: "navy" };
export const TierBadge = ({ tier, score }: { tier: string | null; score?: number | null }) =>
  tier ? <Badge tone={TIER[tier] ?? "neutral"}>{score !== undefined && score !== null ? `${Number(score).toFixed(0)} · ` : ""}{tier}</Badge> : <Badge>Not scored</Badge>;

const APPROVAL: Record<string, Tone> = { approved: "green", conditional: "amber", watch: "amber", hold: "red", pending: "neutral", not_required: "blue" };
export const ApprovalBadge = ({ status }: { status: string }) => <Badge tone={APPROVAL[status] ?? "neutral"}>{status === "not_required" ? "FSVP not required" : label(status)}</Badge>;

const SEV: Record<string, Tone> = { critical: "red", high: "red", medium: "amber", low: "neutral" };
export const SeverityBadge = ({ severity }: { severity: string }) => <Badge tone={SEV[severity] ?? "neutral"}>{label(severity)}</Badge>;

export function ExpiryBadge({ state, days }: { state: string; days: number | null }) {
  if (state === "expired") return <Badge tone="red">Expired {days !== null ? `${-days}d ago` : ""}</Badge>;
  if (state === "expiring_7" || state === "expiring_30") return <Badge tone="amber">Expires in {days}d</Badge>;
  if (state === "expiring_60") return <Badge tone="blue">Expires in {days}d</Badge>;
  if (state === "pending_review") return <Badge tone="amber">Needs review</Badge>;
  if (state === "valid") return <Badge tone="green">Valid</Badge>;
  return <Badge>{label(state)}</Badge>;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center"><p className="font-medium text-slate-700">{title}</p>{children ? <div className="mt-1 text-sm text-muted-foreground">{children}</div> : null}</div>;
}

export function ErrorNote({ message, className }: { message: string; className?: string }) {
  return <div role="alert" className={cn("rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800", className)}>{message}</div>;
}

export const SupplierLink = ({ id, name }: { id: string; name: string }) => <Link className="font-medium text-slate-900 hover:underline" href={`/suppliers/${id}`}>{name}</Link>;
