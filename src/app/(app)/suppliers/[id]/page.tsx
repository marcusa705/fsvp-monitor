import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { recomputeRisk, today } from "@/lib/services";
import { can } from "@core/permissions.ts";
import { computeFdaScorecard } from "@core/fda-scorecard.ts";
import { importGreenLight } from "@core/compliance.ts";
import type { RiskBreakdown } from "@core/risk-scoring.ts";
import type { DocumentLite, FdaEvent } from "@core/types.ts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApprovalBadge, Empty, ErrorNote, ExpiryBadge, SeverityBadge, StatusBadge, TierBadge } from "@/components/common";
import { ExportButton } from "@/components/export-button";
import { RiskDialog } from "@/components/supplier/risk-dialog";
import { ImportAlertCheck, MatchReview } from "@/components/supplier/fda-actions";
import { FdaScorecardGrid } from "@/components/fda-scorecard";
import { UploadDrawer } from "@/components/upload-drawer";
import { UploadLinkDialog } from "@/components/upload-link";
import { OpenCapaDialog } from "@/components/capa-dialog";
import { MonitorButton } from "@/components/monitor-button";
import { ShipmentHistory } from "@/components/charts";
import { country, fmtDate, label, olderThan } from "@/lib/format";

const LIGHT = { go: ["green", "Go"], caution: ["amber", "Caution"], stop: ["red", "Stop"] } as const;

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const user = await requireUser();
  const db = await createUserClient();
  let s = await db.from("suppliers").select("*").eq("id", id).maybeSingle();
  if (s.error) return <ErrorNote message={`Could not load supplier: ${s.error.message}`} />;
  if (!s.data) notFound();
  // Self-heal: compute the explainable breakdown if missing or older than a day.
  const stale = !s.data.risk_breakdown_json || olderThan(s.data.risk_computed_at, 24);
  let computed: RiskBreakdown & { status_reasons?: string[] } | null = null;
  if (stale) {
    const rr = await recomputeRisk(user.organization_id, id);
    if (rr.ok && "persisted" in rr.value) computed = { ...rr.value.breakdown, status_reasons: rr.value.reasons };
    else if (rr.ok) s = await db.from("suppliers").select("*").eq("id", id).maybeSingle();
  }
  const sup = s.data!;

  const [fac, prods, plans, docs, events, alerts, ships, verifs, evals, capas, holds, changes, specsCoa] = await Promise.all([
    db.from("supplier_facilities").select("*").eq("supplier_id", id).order("name"),
    db.from("products").select("*").eq("supplier_id", id).order("name"),
    db.from("fsvp_plans").select("id,product_id,version,status,qi_signed_at,next_review_date,verification_type,verification_frequency").eq("supplier_id", id).order("version", { ascending: false }),
    db.from("v_documents").select("*").eq("supplier_id", id).order("created_at", { ascending: false }),
    db.from("fda_events").select("*").eq("supplier_id", id).order("event_date", { ascending: false, nullsFirst: false }),
    db.from("regulatory_alerts").select("*").eq("supplier_id", id).order("created_at", { ascending: false }),
    db.from("shipments").select("*").eq("supplier_id", id).order("entry_date"),
    db.from("verification_activities").select("*").eq("supplier_id", id).is("voided_at", null).order("created_at", { ascending: false }),
    db.from("supplier_evaluations").select("*").eq("supplier_id", id).order("evaluation_date", { ascending: false }),
    db.from("capa_records").select("id,title,status,severity,due_date,opened_at").eq("supplier_id", id).order("opened_at", { ascending: false }),
    db.from("lot_holds").select("*").eq("supplier_id", id).order("held_at", { ascending: false }),
    db.from("supplier_change_events").select("*").eq("supplier_id", id).order("created_at", { ascending: false }),
    db.from("coa_results").select("id,product_id,lot_number,test_date,status,lab_name").eq("supplier_id", id).order("test_date", { ascending: false }),
  ]);
  const loadError = [fac, prods, plans, docs, events, alerts, ships, verifs, evals, capas, holds, changes, specsCoa].find((r) => r.error)?.error;
  const breakdown = computed ?? (sup.risk_breakdown_json as (RiskBreakdown & { status_reasons?: string[] }) | null);
  const feiCount = new Set([sup.fei_number, ...(fac.data ?? []).filter((f) => !f.archived_at).map((f) => f.fei_number), ...(prods.data ?? []).map((p) => p.manufacturer_fei)].filter(Boolean)).size;
  const card = computeFdaScorecard({ events: (events.data ?? []) as FdaEvent[], feiCount, importAlertCheckedAt: sup.import_alert_checked_at, today: today() });
  const openAlerts = (alerts.data ?? []).filter((a) => a.status !== "resolved").map((a) => ({ severity: a.severity, needsReview: a.match_basis === "firm_name" }));
  const activeHolds = (holds.data ?? []).filter((h) => h.status === "held");
  const signedByProduct = new Map((plans.data ?? []).filter((p) => p.status === "signed").map((p) => [p.product_id, p]));
  const canEdit = can(user, "edit_records");

  // Shipment volume by month (last 12 months) for the chart.
  const months = new Map<string, { month: string; kg: number; refused: number }>();
  for (const sh of ships.data ?? []) {
    const m = sh.entry_date.slice(0, 7);
    const row = months.get(m) ?? { month: m, kg: 0, refused: 0 };
    row.kg += Number(sh.quantity_kg ?? 0);
    if (sh.fda_disposition === "refused") row.refused += 1;
    months.set(m, row);
  }

  return (
    <>
      <div className="mb-1 text-sm text-muted-foreground"><Link href="/suppliers" className="hover:underline">Suppliers</Link> / {sup.name}</div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{sup.name}</h1>
          <p className="text-sm text-muted-foreground">{country(sup.country)} · {label(sup.supplier_type)} · FEI {sup.fei_number ?? "not on file"}</p>
          <div className="mt-2 flex flex-wrap gap-2"><StatusBadge status={sup.status} /><TierBadge tier={sup.risk_tier} score={sup.risk_score} /><ApprovalBadge status={sup.approval_status} />
            {sup.reevaluation_required ? <Badge tone="red">Re-evaluation required</Badge> : null}{activeHolds.length ? <Badge tone="red">{activeHolds.length} active hold(s)</Badge> : null}</div>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <RiskDialog supplierId={id} breakdown={breakdown} />
          {can(user, "run_monitor") ? <MonitorButton supplierId={id} /> : null}
          <ExportButton supplierId={id} compact />
        </div>
      </div>
      {loadError ? <ErrorNote className="mb-4" message={`Some sections could not load: ${loadError.message}`} /> : null}
      {breakdown?.status_reasons?.length ? <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><strong>Needs attention:</strong> {breakdown.status_reasons.join(" · ")}</div> : null}

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview & risk</TabsTrigger>
          <TabsTrigger value="products">Products & plans</TabsTrigger>
          <TabsTrigger value="documents">Documents ({(docs.data ?? []).filter((d) => !d.voided_at).length})</TabsTrigger>
          <TabsTrigger value="fda">FDA records ({(events.data ?? []).filter((e) => !e.match_rejected).length})</TabsTrigger>
          <TabsTrigger value="shipments">Shipments</TabsTrigger>
          <TabsTrigger value="verification">Verification & evaluations</TabsTrigger>
          <TabsTrigger value="capa">CAPA & holds</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2"><CardHeader><CardTitle>FDA scorecard</CardTitle><CardDescription>Everything FDA publishes about this supplier, checked daily.{sup.fei_number ? <> <a className="underline" target="_blank" rel="noopener" href={`https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=${sup.fei_number}`}>FDA firm profile <ExternalLink className="inline h-3 w-3" /></a></> : null}</CardDescription></CardHeader>
            <CardContent><FdaScorecardGrid card={card} />{canEdit ? <div className="mt-4"><ImportAlertCheck supplierId={id} country={sup.country} /></div> : null}
              {sup.import_alert_checked_at ? <p className="mt-2 text-xs text-muted-foreground">Import alerts last checked {fmtDate(sup.import_alert_checked_at)} by {sup.import_alert_checked_by}{sup.import_alert_note ? ` — ${sup.import_alert_note}` : ""}</p> : null}</CardContent></Card>
          <Card><CardHeader><CardTitle>Corporate & facility details</CardTitle></CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                {([["Address", sup.address], ["DUNS", sup.duns_number], ["FDA FFR number", sup.fda_registration_number], ["FDA registration", `${label(sup.fda_reg_status)}${sup.ffr_renewed_on ? ` · renewed ${fmtDate(sup.ffr_renewed_on)}` : ""}`], ["U.S. agent", sup.us_agent_name ? `${sup.us_agent_name} (${sup.us_agent_email ?? "—"})` : null], ["Contact", sup.contact_name ? `${sup.contact_name} · ${sup.contact_email ?? ""}` : null], ["Last evaluation", fmtDate(sup.last_evaluation_date)], ["Next evaluation due", fmtDate(sup.next_evaluation_due)], ["Last FDA check", fmtDate(sup.last_checked_at)]] as [string, string | null][]).map(([k, v]) => (
                  <div key={k} className="grid grid-cols-5 gap-2"><dt className="col-span-2 text-muted-foreground">{k}</dt><dd className="col-span-3">{v ?? "—"}</dd></div>
                ))}
              </dl>
              <h4 className="mb-1 mt-4 text-xs font-semibold uppercase text-slate-500">Facilities</h4>
              {(fac.data ?? []).map((f) => <p key={f.id} className="text-sm">{f.name}{f.fei_number ? <span className="text-xs text-muted-foreground"> · FEI {f.fei_number}</span> : null}{f.fda_locked ? <Badge className="ml-1" tone="blue">from FDA</Badge> : null}</p>)}
              {!(fac.data ?? []).length ? <p className="text-sm text-muted-foreground">Main site only.</p> : null}
              {(changes.data ?? []).length ? <><h4 className="mb-1 mt-4 text-xs font-semibold uppercase text-slate-500">Supplier changes</h4>{(changes.data ?? []).map((c) => <p key={c.id} className="text-sm">{fmtDate(c.effective_date)} · {label(c.change_type)}: {c.description}</p>)}</> : null}
            </CardContent></Card>
        </TabsContent>

        <TabsContent value="products">
          <Card><CardHeader className="flex-row items-center justify-between"><div><CardTitle>Linked products</CardTitle><CardDescription>Green light = can this food be imported from this supplier today?</CardDescription></div>
            {canEdit ? <Button asChild><Link href={`/fsvp-plans/new?supplier=${id}`}>New FSVP plan</Link></Button> : null}</CardHeader>
            <CardContent>{(prods.data ?? []).length ? (
              <Table><THead><TR><TH>Product</TH><TH>FDA / HS code</TH><TH>Category</TH><TH>Pathway</TH><TH>FSVP plan</TH><TH>Import green light</TH></TR></THead><TBody>
                {(prods.data ?? []).map((p) => {
                  const plan = signedByProduct.get(p.id);
                  const gl = importGreenLight({ supplier: { approval_status: sup.approval_status, reevaluation_required: sup.reevaluation_required, fda_reg_status: sup.fda_reg_status }, product: p, signedPlan: plan ?? null, holds: activeHolds, openAlerts, documents: (docs.data ?? []) as DocumentLite[], verificationDue: sup.next_verification_due, today: today() });
                  const [tone, word] = LIGHT[gl.light];
                  return (
                    <TR key={p.id}>
                      <TD><div className="font-medium">{p.name}</div><div className="text-xs text-muted-foreground">{p.is_rte ? "Ready to eat" : "Further processed"}{p.sahcodha ? " · SAHCODHA" : ""}{p.allergens?.length ? ` · allergens: ${p.allergens.join(", ")}` : ""}</div></TD>
                      <TD className="font-mono text-xs">{p.fda_product_code ?? "—"}<br />{p.hs_code ?? ""}</TD>
                      <TD>{label(p.hazard_category)}</TD>
                      <TD>{label(p.fsvp_pathway ?? "not recorded")}</TD>
                      <TD>{plan ? <Link className="text-sm underline" href={`/fsvp-plans/${plan.id}`}>v{plan.version} signed {fmtDate(plan.qi_signed_at)}</Link> : (plans.data ?? []).find((x) => x.product_id === p.id && x.status === "draft") ? <Link className="text-sm text-expiring underline" href={`/fsvp-plans/${(plans.data ?? []).find((x) => x.product_id === p.id && x.status === "draft")!.id}`}>Draft</Link> : <span className="text-sm text-red-700">None</span>}</TD>
                      <TD><Badge tone={tone}>{word}</Badge><ul className="mt-1 text-xs text-slate-600">{[...gl.blockers, ...gl.warnings].slice(0, 3).map((b) => <li key={b}>• {b}</li>)}</ul></TD>
                    </TR>
                  );
                })}
              </TBody></Table>) : <Empty title="No products linked yet" />}</CardContent></Card>
        </TabsContent>

        <TabsContent value="documents">
          <Card><CardHeader className="flex-row items-center justify-between"><div><CardTitle>Document vault</CardTitle><CardDescription>Certificates, audits, COAs, HACCP plans and registration evidence</CardDescription></div>
            {canEdit ? <div className="flex gap-2"><UploadLinkDialog supplierId={id} supplierName={sup.name} /><UploadDrawer suppliers={[{ id, name: sup.name }]} products={(prods.data ?? []).map((p) => ({ id: p.id, name: p.name, supplier_id: id }))} defaultSupplierId={id} /></div> : null}</CardHeader>
            <CardContent>
              <Table><THead><TR><TH>Document</TH><TH>Type</TH><TH>Issued</TH><TH>Expires</TH><TH>Status</TH><TH /></TR></THead><TBody>
                {(docs.data ?? []).filter((d) => !d.voided_at).map((d) => (
                  <TR key={d.id}>
                    <TD><div className="font-medium">{d.title}</div><div className="text-xs text-muted-foreground">{d.certifying_body ?? ""}{d.gfsi_scheme ? ` · ${label(d.gfsi_scheme)} ${d.audit_grade ?? ""}` : ""}{d.language !== "English" ? ` · ${d.language}${d.has_english_translation ? " (EN available)" : " — no English translation"}` : ""}</div></TD>
                    <TD>{label(d.doc_type)}</TD><TD>{fmtDate(d.issue_date)}</TD><TD>{fmtDate(d.expiry_date)}</TD>
                    <TD><ExpiryBadge state={d.expiry_state} days={d.days_to_expiry} /></TD>
                    <TD className="text-right">{d.status === "pending_review" && canEdit ? (
                      <UploadDrawer suppliers={[{ id, name: sup.name }]} products={(prods.data ?? []).map((p) => ({ id: p.id, name: p.name, supplier_id: id }))} pending={{ id: d.id, title: d.title, supplier_id: id, ai: d.ai_extracted_metadata_json && "values" in d.ai_extracted_metadata_json && "confidence" in d.ai_extracted_metadata_json ? d.ai_extracted_metadata_json : null, extraction_error: d.extraction_error }} trigger={<Button size="sm">Review</Button>} />
                    ) : <a className="text-sm underline" href={`/api/documents/${d.id}/file`} target="_blank" rel="noopener">Open</a>}</TD>
                  </TR>
                ))}
              </TBody></Table>
            </CardContent></Card>
        </TabsContent>

        <TabsContent value="fda">
          <Card><CardHeader><CardTitle>FDA records</CardTitle><CardDescription>Inspections, 483s, warning letters, refusals, import alerts and recalls. Records matched by company name need a person to confirm.</CardDescription></CardHeader>
            <CardContent>{(events.data ?? []).length ? (
              <Table><THead><TR><TH>Date</TH><TH>Type</TH><TH>Classification</TH><TH>Summary</TH><TH /></TR></THead><TBody>
                {(events.data ?? []).map((e) => (
                  <TR key={e.id} className={e.match_rejected ? "opacity-40" : ""}>
                    <TD>{fmtDate(e.event_date)}</TD><TD>{label(e.source)}</TD><TD>{e.classification ?? "—"}</TD>
                    <TD className="max-w-md text-sm">{e.summary}{e.url ? <> <a className="underline" href={e.url} target="_blank" rel="noopener">source</a></> : null}</TD>
                    <TD>{e.needs_match_review && !e.match_rejected && canEdit ? <MatchReview eventId={e.id} /> : e.match_rejected ? "Rejected" : e.reviewed_by ? <span className="text-xs text-muted-foreground">Confirmed by {e.reviewed_by}</span> : null}</TD>
                  </TR>
                ))}
              </TBody></Table>) : <Empty title="No FDA records on file" />}
              <h4 className="mb-2 mt-6 text-sm font-semibold">Alerts</h4>
              {(alerts.data ?? []).map((a) => <div key={a.id} className="mb-2 flex flex-wrap items-center gap-2 text-sm"><SeverityBadge severity={a.severity} /><span className={a.status === "resolved" ? "text-muted-foreground line-through" : ""}>{a.title}</span><span className="text-xs text-muted-foreground">{label(a.status)}</span></div>)}
            </CardContent></Card>
        </TabsContent>

        <TabsContent value="shipments">
          <Card><CardHeader><CardTitle>Shipment volume & FDA entry history</CardTitle><CardDescription>Entries, holds and refusals at the U.S. border</CardDescription></CardHeader>
            <CardContent>{months.size ? <ShipmentHistory data={[...months.values()]} /> : null}
              <Table><THead><TR><TH>Entry</TH><TH>Date</TH><TH>Port</TH><TH>Volume</TH><TH>FDA disposition</TH><TH>Arrival check</TH></TR></THead><TBody>
                {[...(ships.data ?? [])].reverse().map((sh) => <TR key={sh.id}><TD className="font-mono text-xs">{sh.entry_number}</TD><TD>{fmtDate(sh.entry_date)}</TD><TD>{sh.port_of_entry}</TD><TD>{Number(sh.quantity_kg ?? 0).toLocaleString()} kg</TD>
                  <TD><Badge tone={sh.fda_disposition === "refused" ? "red" : sh.fda_disposition === "detained" ? "amber" : "green"}>{label(sh.fda_disposition)}</Badge>{sh.refusal_charges ? <span className="ml-1 text-xs">{sh.refusal_charges}</span> : null}</TD><TD>{label(sh.arrival_check_result)}</TD></TR>)}
              </TBody></Table>
              {!(ships.data ?? []).length ? <Empty title="No entries recorded" /> : null}
            </CardContent></Card>
        </TabsContent>

        <TabsContent value="verification" className="grid gap-6 lg:grid-cols-2">
          <Card><CardHeader><CardTitle>Verification activities</CardTitle><CardDescription>21 CFR 1.506 — audits, sampling & testing, records review</CardDescription></CardHeader>
            <CardContent className="space-y-2">{(verifs.data ?? []).map((v) => (
              <div key={v.id} className="rounded-md border border-slate-200 p-3 text-sm">
                <div className="flex justify-between"><span className="font-medium">{label(v.activity_type)}</span>{v.status === "scheduled" ? <Badge tone={v.due_date < today() ? "red" : "blue"}>Due {fmtDate(v.due_date)}</Badge> : <Badge tone={v.result === "fail" ? "red" : v.result === "conditional" ? "amber" : "green"}>{label(v.result)}</Badge>}</div>
                <p className="text-xs text-muted-foreground">{v.performed_on ? `${fmtDate(v.performed_on)} · ${v.performed_by ?? ""}` : ""}{v.auditor_name ? ` · auditor ${v.auditor_name}${v.auditor_independent && v.auditor_no_conflict ? " (independent, no conflict)" : ""}` : ""}{v.qi_reviewed_at ? ` · QI reviewed ${fmtDate(v.qi_reviewed_at)}` : ""}</p>
                {v.notes ? <p className="text-xs">{v.notes}</p> : null}
              </div>))}
              {!(verifs.data ?? []).length ? <Empty title="No verification activities" /> : null}
              {(specsCoa.data ?? []).length ? <><h4 className="pt-2 text-sm font-semibold">COA results vs. specs</h4>{(specsCoa.data ?? []).map((c) => <p key={c.id} className="text-sm">Lot {c.lot_number} · {fmtDate(c.test_date)} · {c.lab_name} <Badge tone={c.status === "pass" ? "green" : c.status === "fail" ? "red" : "amber"}>{label(c.status)}</Badge></p>)}</> : null}
            </CardContent></Card>
          <Card><CardHeader><CardTitle>Supplier evaluations</CardTitle><CardDescription>21 CFR 1.505 — reevaluate at least every 3 years or when new information arises</CardDescription></CardHeader>
            <CardContent className="space-y-2">{(evals.data ?? []).map((e) => (
              <div key={e.id} className={`rounded-md border border-slate-200 p-3 text-sm ${e.voided_at ? "opacity-50" : ""}`}>
                <div className="flex justify-between"><span className="font-medium">{e.is_reevaluation ? "Reevaluation" : "Evaluation"} · {fmtDate(e.evaluation_date)}</span><Badge tone={e.conclusion === "approve" ? "green" : e.conclusion === "approve_conditional" ? "amber" : "red"}>{label(e.conclusion)}</Badge></div>
                <p className="text-xs text-muted-foreground">{e.qi_signed_at ? `QI-signed ${fmtDate(e.qi_signed_at)}` : "Not signed"} · next due {fmtDate(e.next_due_date)}{e.voided_at ? ` · VOIDED: ${e.void_reason}` : ""}</p>
              </div>))}
              {!(evals.data ?? []).length ? <Empty title="Not evaluated yet" /> : null}
            </CardContent></Card>
        </TabsContent>

        <TabsContent value="capa" className="grid gap-6 lg:grid-cols-2">
          <Card><CardHeader className="flex-row items-center justify-between"><CardTitle>Corrective actions</CardTitle>{canEdit ? <OpenCapaDialog supplierId={id} size="sm" /> : null}</CardHeader>
            <CardContent className="space-y-2">{(capas.data ?? []).map((c) => <Link key={c.id} href={`/alerts/capa/${c.id}`} className="block rounded-md border border-slate-200 p-3 text-sm hover:bg-slate-50"><div className="flex justify-between"><span className="font-medium">{c.title}</span><Badge tone={c.status === "closed" ? "green" : "amber"}>{label(c.status)}</Badge></div><p className="text-xs text-muted-foreground">{label(c.severity)} · opened {fmtDate(c.opened_at)} · due {fmtDate(c.due_date)}</p></Link>)}
              {!(capas.data ?? []).length ? <Empty title="No CAPAs" /> : null}</CardContent></Card>
          <Card><CardHeader><CardTitle>Holds</CardTitle><CardDescription>Lots, products or the whole supplier held from use</CardDescription></CardHeader>
            <CardContent className="space-y-2">{(holds.data ?? []).map((h) => <div key={h.id} className="rounded-md border border-slate-200 p-3 text-sm"><div className="flex justify-between"><span className="font-medium">{h.scope === "supplier" ? "Entire supplier" : h.scope === "product" ? "Product" : `Lot ${h.lot_number}`}</span><Badge tone={h.status === "held" ? "red" : "green"}>{label(h.status)}</Badge></div><p className="text-xs">{h.reason}</p><p className="text-xs text-muted-foreground">Held {fmtDate(h.held_at)} by {h.held_by}{h.released_at ? ` · released ${fmtDate(h.released_at)}: ${h.release_note}` : ""}</p></div>)}
              {!(holds.data ?? []).length ? <Empty title="No holds" /> : null}</CardContent></Card>
        </TabsContent>
      </Tabs>
    </>
  );
}
