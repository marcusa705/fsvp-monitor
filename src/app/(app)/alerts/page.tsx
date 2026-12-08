import Link from "next/link";
import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { can } from "@core/permissions.ts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty, ErrorNote, PageHeader, SeverityBadge } from "@/components/common";
import { AlertActions } from "@/components/alert-actions";
import { OpenCapaDialog } from "@/components/capa-dialog";
import { MonitorButton } from "@/components/monitor-button";
import { fmtDate, fmtDateTime, label } from "@/lib/format";

export const metadata = { title: "Regulatory alerts" };

export default async function AlertsPage() {
  const user = await requireUser();
  const db = await createUserClient();
  const [a, c, runs] = await Promise.all([
    db.from("regulatory_alerts").select("*,suppliers(name)").order("status").order("created_at", { ascending: false }),
    db.from("capa_records").select("id,title,status,severity,due_date,opened_at,supplier_id,suppliers(name)").is("voided_at", null).order("opened_at", { ascending: false }),
    db.from("monitor_runs").select("started_at,status,suppliers_checked,new_events,alerts_created,source_errors").order("started_at", { ascending: false }).limit(1),
  ]);
  const err = a.error ?? c.error;
  const open = (a.data ?? []).filter((x) => x.status !== "resolved");
  const last = runs.data?.[0];
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <PageHeader title="Regulatory Alerts & CAPA" description="24/7 monitor of FDA import alerts, warning letters, inspections, refusals and recalls for your suppliers, and the corrective actions that follow."
        actions={can(user, "run_monitor") ? <MonitorButton /> : null} />
      {last ? <p className="-mt-4 mb-4 text-xs text-muted-foreground">Last monitor run {fmtDateTime(last.started_at)} · {label(last.status)} · {last.suppliers_checked} suppliers · {last.new_events} new records · {last.alerts_created} alerts{(last.source_errors as unknown[])?.length ? ` · ${(last.source_errors as unknown[]).length} note(s)` : ""}</p> : null}
      {err ? <ErrorNote message={err.message} /> : null}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2"><CardHeader><CardTitle>Alerts ({open.length} open)</CardTitle><CardDescription>Acknowledge, open a CAPA, or resolve with a note. Name-matched records must be confirmed first.</CardDescription></CardHeader>
          <CardContent className="space-y-3">{(a.data ?? []).map((x) => (
            <div key={x.id} className={`rounded-md border p-3 ${x.status === "resolved" ? "border-slate-100 opacity-60" : x.severity === "critical" ? "border-red-200 bg-red-50/40" : "border-slate-200"}`}>
              <div className="flex flex-wrap items-center gap-2"><SeverityBadge severity={x.severity} /><span className="font-medium">{x.title}</span><Badge>{label(x.status)}</Badge>{x.match_basis === "firm_name" ? <Badge tone="amber">Confirm match</Badge> : null}</div>
              <p className="mt-1 text-sm"><Link className="font-medium hover:underline" href={`/suppliers/${x.supplier_id}`}>{(x.suppliers as unknown as { name: string }).name}</Link> · {x.summary}</p>
              <p className="text-xs text-muted-foreground">{label(x.alert_type)} · {x.fda_reference_id} · event {fmtDate(x.event_date)}{x.source_url ? <> · <a className="underline" href={x.source_url} target="_blank" rel="noopener">FDA source</a></> : null}{x.resolution_note ? ` · resolved: ${x.resolution_note}` : ""}</p>
              {x.status !== "resolved" && can(user, "edit_records") ? <div className="mt-2 flex flex-wrap gap-2"><AlertActions alertId={x.id} status={x.status} /><OpenCapaDialog supplierId={x.supplier_id} alertId={x.id} defaultTitle={x.title} size="sm" /></div> : null}
            </div>))}
            {!(a.data ?? []).length ? <Empty title="No alerts" /> : null}
          </CardContent></Card>
        <Card><CardHeader><CardTitle>CAPA tracker</CardTitle><CardDescription>21 CFR 1.508 corrective actions</CardDescription></CardHeader>
          <CardContent className="space-y-2">{(c.data ?? []).map((x) => (
            <Link key={x.id} href={`/alerts/capa/${x.id}`} className="block rounded-md border border-slate-200 p-3 hover:bg-slate-50">
              <div className="flex justify-between gap-2"><span className="text-sm font-medium">{x.title}</span><Badge tone={x.status === "closed" ? "green" : "amber"}>{label(x.status)}</Badge></div>
              <p className="text-xs text-muted-foreground">{(x.suppliers as unknown as { name: string }).name} · {label(x.severity)} · due <span className={x.status !== "closed" && x.due_date && x.due_date < today ? "text-red-700" : ""}>{fmtDate(x.due_date)}</span></p>
            </Link>))}
            {!(c.data ?? []).length ? <Empty title="No CAPAs" /> : null}
          </CardContent></Card>
      </div>
    </>
  );
}
