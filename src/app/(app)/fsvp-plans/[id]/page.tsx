import Link from "next/link";
import { notFound } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { can, whyNot } from "@core/permissions.ts";
import type { HazardAnalysis, IntendedUse } from "@core/hazard-analysis.ts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ErrorNote, PageHeader } from "@/components/common";
import { ExportButton } from "@/components/export-button";
import { SignPlan } from "@/components/sign-plan";
import { fmtDateTime, label } from "@/lib/format";

export default async function PlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const db = await createUserClient();
  const r = await db.from("fsvp_plans").select("*,suppliers(id,name),products(name,fda_product_code),signer:qi_signed_by(full_name,email)").eq("id", id).maybeSingle();
  if (r.error) return <ErrorNote message={r.error.message} />;
  if (!r.data) notFound();
  const p = r.data;
  const ha = p.hazard_analysis_json as HazardAnalysis;
  const use = p.intended_use_json as Partial<IntendedUse>;
  const sup = p.suppliers as unknown as { id: string; name: string };
  const signer = p.signer as unknown as { full_name: string; email: string } | null;
  return (
    <>
      <PageHeader title={`${(p.products as unknown as { name: string }).name}`} description={`FSVP plan v${p.version} · ${sup.name}`}
        actions={<><Link className="self-center text-sm underline" href={`/suppliers/${sup.id}`}>Supplier workspace</Link><ExportButton supplierId={sup.id} compact /></>} />
      <div className="mb-4 flex items-center gap-2">
        <Badge tone={p.status === "signed" ? "green" : p.status === "draft" ? "amber" : "neutral"}>{label(p.status)}</Badge>
        {p.status === "signed" ? <span className="flex items-center gap-1 text-sm text-muted-foreground"><ShieldCheck className="h-4 w-4 text-compliant" />Signed by {signer?.full_name} on {fmtDateTime(p.qi_signed_at)}</span> : null}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardHeader><CardTitle>Hazard analysis</CardTitle></CardHeader><CardContent>
          <Table><THead><TR><TH>Hazard</TH><TH>Type</TH><TH>S×L</TH><TH>SAHCODHA</TH><TH>Control</TH><TH>Rationale</TH></TR></THead><TBody>
            {ha.hazards.map((h) => <TR key={h.id}><TD className="font-medium">{h.hazard}</TD><TD>{label(h.kind)}{h.chemical_subtype ? ` (${label(h.chemical_subtype)})` : ""}</TD><TD>{h.severity}×{h.likelihood}</TD><TD>{h.sahcodha ? <Badge tone="red">Yes</Badge> : "No"}</TD><TD>{h.requires_control ? label(h.controlled_by) : "Not required"}</TD><TD className="text-xs">{h.rationale}</TD></TR>)}
          </TBody></Table>
          <p className="mt-3 text-xs text-muted-foreground">Factors considered: {(ha.factors_considered ?? []).map(label).join(", ") || "—"}</p>
        </CardContent></Card>
        <div className="space-y-6">
          <Card><CardHeader><CardTitle>Intended use & verification</CardTitle></CardHeader><CardContent className="space-y-1 text-sm">
            <p>{use.ready_to_eat ? "Ready to eat" : "Further processing"} · kill step by {label(use.kill_step_by ?? "none")} · {label(use.consumers ?? "general")}</p>
            <p className="text-muted-foreground">{use.description}</p>
            <p className="pt-2"><strong>{label(p.verification_type)}</strong>, {label(p.verification_frequency)}</p>
            <p className="text-muted-foreground">{p.verification_justification ?? "No justification yet"}</p>
          </CardContent></Card>
          <Card><CardHeader><CardTitle>Sign-off</CardTitle></CardHeader><CardContent className="text-sm">
            {p.status === "draft" ? (can(user, "sign_plan") ? <SignPlan planId={p.id} /> : <p className="text-amber-800">{whyNot(user, "sign_plan")}</p>) : (
              <div className="space-y-1 break-all"><p>{p.attestation}</p><p className="text-xs text-muted-foreground">QI basis: {(p.qi_credentials_snapshot as { basis?: string } | null)?.basis}</p><p className="font-mono text-[11px] text-muted-foreground">SHA-256 {p.signature_hash}</p></div>)}
          </CardContent></Card>
        </div>
      </div>
    </>
  );
}
