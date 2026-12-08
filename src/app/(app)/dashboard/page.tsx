import Link from "next/link";
import { AlertOctagon, CalendarClock, Gauge, Truck } from "lucide-react";
import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { computeReadiness } from "@core/compliance.ts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ErrorNote, PageHeader, SeverityBadge } from "@/components/common";
import { ExportButton } from "@/components/export-button";
import { RiskDistribution } from "@/components/charts";
import { MonitorButton } from "@/components/monitor-button";
import { fmtDate, isoDaysFromNow, label } from "@/lib/format";
import { can } from "@core/permissions.ts";

export const metadata = { title: "Dashboard" };
const today = () => new Date().toISOString().slice(0, 10);

export default async function Dashboard() {
  const user = await requireUser();
  const db = await createUserClient();
  const in30 = isoDaysFromNow(30);
  const [sup, procs, prods, plans, evals, verif, capas, docs, alerts, events] = await Promise.all([
    db.from("suppliers").select("id,name,approval_status,risk_tier,archived_at,hidden_at"),
    db.from("organization_procedures").select("procedure_key,status,review_due"),
    db.from("products").select("id,supplier_id,fsvp_pathway,pathway_reason,link_status"),
    db.from("fsvp_plans").select("id,product_id,hazard_analysis_json,verification_frequency").eq("status", "signed"),
    db.from("supplier_evaluations").select("supplier_id,evaluation_date,voided_at").not("qi_signed_at", "is", null),
    db.from("verification_activities").select("plan_id,performed_on,result,voided_at").eq("status", "completed"),
    db.from("capa_records").select("status,due_date,voided_at"),
    db.from("v_documents").select("id", { count: "exact", head: true }).eq("status", "active").is("voided_at", null).gte("expiry_date", today()).lte("expiry_date", in30),
    db.from("regulatory_alerts").select("id,supplier_id,alert_type,title,summary,severity,status,event_date,created_at,match_basis,suppliers(name)").order("created_at", { ascending: false }).limit(40),
    db.from("fda_events").select("id,supplier_id,source,classification,summary,event_date,needs_match_review,suppliers(name)").neq("match_rejected", true).order("event_date", { ascending: false, nullsFirst: false }).limit(15),
  ]);
  const firstError = [sup, procs, prods, plans, evals, verif, capas, docs, alerts, events].find((r) => r.error)?.error;
  const active = (sup.data ?? []).filter((s) => !s.archived_at && !s.hidden_at);
  const activeIds = new Set(active.map((s) => s.id));
  const readiness = computeReadiness({
    today: today(),
    procedures: procs.data ?? [],
    activeSuppliers: active,
    activeProducts: (prods.data ?? []).filter((p) => activeIds.has(p.supplier_id) && p.link_status !== "archived"),
    signedPlans: (plans.data ?? []).map((p) => ({ id: p.id, product_id: p.product_id, verification_frequency: p.verification_frequency, hazard_count: (p.hazard_analysis_json as { hazards?: unknown[] })?.hazards?.length ?? 0 })),
    signedEvaluations: (evals.data ?? []).map((e) => ({ supplier_id: e.supplier_id, evaluation_date: e.evaluation_date, voided: !!e.voided_at })),
    completedVerifications: (verif.data ?? []).map((v) => ({ plan_id: v.plan_id, performed_on: v.performed_on!, result: v.result, voided: !!v.voided_at })),
    capas: (capas.data ?? []).map((c) => ({ status: c.status, due_date: c.due_date, voided: !!c.voided_at })),
  });
  const openAlerts = (alerts.data ?? []).filter((a) => a.status !== "resolved");
  const fdaRisk = openAlerts.filter((a) => a.alert_type !== "reevaluation_required");
  const tiers = ["Low", "Medium", "High", "Critical"].map((tier) => ({ tier, count: active.filter((s) => s.risk_tier === tier).length }));
  const feed = [
    ...(alerts.data ?? []).filter((a) => a.alert_type !== "reevaluation_required").map((a) => ({ key: `a${a.id}`, date: a.event_date ?? a.created_at.slice(0, 10), supplier: (a.suppliers as unknown as { name: string })?.name, supplierId: a.supplier_id, title: a.title, detail: a.summary, severity: a.severity, resolved: a.status === "resolved", review: a.match_basis === "firm_name" })),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);

  const kpis = [
    { label: "Active foreign suppliers", value: active.filter((s) => s.approval_status !== "not_required").length, icon: Truck, tone: "text-slate-900", href: "/suppliers" },
    { label: "Overall FSVP readiness", value: `${readiness.overall}%`, icon: Gauge, tone: readiness.overall >= 80 ? "text-compliant" : readiness.overall >= 50 ? "text-expiring" : "text-alert", href: "#pillars" },
    { label: "Documents expiring < 30 days", value: docs.count ?? 0, icon: CalendarClock, tone: docs.count ? "text-expiring" : "text-compliant", href: "/documents?expiring=30" },
    { label: "Active FDA risk alerts", value: fdaRisk.length, icon: AlertOctagon, tone: fdaRisk.length ? "text-alert" : "text-compliant", href: "/alerts" },
  ];

  return (
    <>
      <PageHeader title="Command Center" description={`FSVP compliance across ${user.organization_name}'s foreign supply chain.`}
        actions={<>{can(user, "run_monitor") ? <MonitorButton /> : null}<ExportButton /></>} />
      {firstError ? <ErrorNote className="mb-4" message={`Some data could not be loaded: ${firstError.message}`} /> : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <Link key={k.label} href={k.href}>
            <Card className="transition-shadow hover:shadow-md"><CardContent className="flex items-center justify-between p-5">
              <div><p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{k.label}</p><p className={`mt-1 text-3xl font-bold ${k.tone}`}>{k.value}</p></div>
              <k.icon className={`h-8 w-8 opacity-80 ${k.tone}`} />
            </CardContent></Card>
          </Link>
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card id="pillars" className="xl:col-span-2">
          <CardHeader><CardTitle>FSVP readiness by pillar</CardTitle><CardDescription>Overall score is the average of the five pillars.</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {readiness.pillars.map((p) => (
              <div key={p.key}>
                <div className="mb-1 flex justify-between text-sm"><span className="font-medium">{p.label}</span><span className="tabular-nums text-muted-foreground">{p.done}/{p.total} · {p.percent}%</span></div>
                <Progress value={p.percent} />
                <p className="mt-0.5 text-xs text-muted-foreground">{p.hint}</p>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Supplier risk distribution</CardTitle><CardDescription>Active suppliers by risk tier</CardDescription></CardHeader>
          <CardContent><RiskDistribution data={tiers} /></CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader><CardTitle>Live regulatory feed</CardTitle><CardDescription>FDA import alerts, refusals, warning letters, inspections and recalls tied to your suppliers</CardDescription></CardHeader>
        <CardContent>
          <ol className="relative ml-2 border-l border-slate-200">
            {feed.map((f) => (
              <li key={f.key} className="mb-4 ml-5">
                <span className={`absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full ring-4 ring-white ${f.resolved ? "bg-slate-300" : f.severity === "critical" ? "bg-alert" : f.severity === "high" ? "bg-red-400" : "bg-expiring"}`} />
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <time className="text-xs text-muted-foreground">{fmtDate(f.date)}</time>
                  <SeverityBadge severity={f.severity} />
                  {f.review ? <span className="text-xs text-expiring">confirm match</span> : null}
                  {f.resolved ? <span className="text-xs text-muted-foreground">resolved</span> : null}
                </div>
                <p className="mt-0.5 text-sm"><Link href={`/suppliers/${f.supplierId}`} className="font-medium hover:underline">{f.supplier}</Link>: {f.title}</p>
                <p className="text-xs text-muted-foreground">{f.detail}</p>
              </li>
            ))}
            {!feed.length ? <li className="ml-5 text-sm text-muted-foreground">No FDA activity linked to your suppliers.</li> : null}
          </ol>
          <p className="mt-2 text-xs text-muted-foreground">Latest raw FDA records: {(events.data ?? []).slice(0, 5).map((e) => `${label(e.source)} (${(e.suppliers as unknown as { name: string })?.name})`).join(" · ") || "none"}</p>
        </CardContent>
      </Card>
    </>
  );
}
