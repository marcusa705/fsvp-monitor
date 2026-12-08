/**
 * Supabase-backed implementations of MonitorRepo and RiskRepo.
 * Used with a SERVICE-ROLE client (bypasses RLS), so EVERY query is explicitly
 * scoped by organization_id — callers must have authorised the user for orgId.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { MonitorRepo, MonitorSummary } from "./monitor.ts";
import type { RiskContext, RiskRepo } from "./risk-service.ts";
import { recomputeSupplierRisk } from "./risk-service.ts";
import { eventKey } from "./alert-rules.ts";
import { err, fromPostgresError, ok, type Result } from "./result.ts";
import type { DocumentLite, FdaEvent } from "./types.ts";
import { FREQUENCY_DAYS } from "./hazard-analysis.ts";
import { addDays } from "./dates.ts";

type Db = SupabaseClient;
const fail = (e: { code?: string; message?: string } | null) => ({ ok: false as const, error: fromPostgresError(e) });

export function createRiskRepo(db: Db): RiskRepo {
  return {
    async loadRiskContext(orgId, supplierId, today): Promise<Result<RiskContext>> {
      const s = await db.from("suppliers")
        .select("id,approval_status,fda_reg_status,import_alert_checked_at,reevaluation_required,next_evaluation_due,fei_number")
        .eq("organization_id", orgId).eq("id", supplierId).maybeSingle();
      if (s.error) return fail(s.error);
      if (!s.data) return err("NOT_FOUND", "Supplier not found");
      const [fac, prod, ev, docs, alerts, holds, plans, verif] = await Promise.all([
        db.from("supplier_facilities").select("fei_number").eq("organization_id", orgId).eq("supplier_id", supplierId).is("archived_at", null),
        db.from("products").select("id,supplier_id,name,hazard_category,is_rte,fda_product_code,sahcodha,link_status,manufacturer_fei,fsvp_pathway").eq("organization_id", orgId).eq("supplier_id", supplierId),
        db.from("fda_events").select("supplier_id,source,external_id,event_date,classification,summary,needs_match_review,match_rejected,is_active").eq("organization_id", orgId).eq("supplier_id", supplierId),
        db.from("compliance_documents").select("id,supplier_id,product_id,doc_type,status,issue_date,expiry_date,gfsi_scheme,audit_grade,audit_score,certifying_body,voided_at").eq("organization_id", orgId).eq("supplier_id", supplierId),
        db.from("regulatory_alerts").select("severity,match_basis,status").eq("organization_id", orgId).eq("supplier_id", supplierId).neq("status", "resolved"),
        db.from("lot_holds").select("scope").eq("organization_id", orgId).eq("supplier_id", supplierId).eq("status", "held"),
        db.from("fsvp_plans").select("id,product_id,verification_frequency").eq("organization_id", orgId).eq("supplier_id", supplierId).eq("status", "signed"),
        db.from("verification_activities").select("plan_id,status,due_date,performed_on,result,voided_at").eq("organization_id", orgId).eq("supplier_id", supplierId).is("voided_at", null),
      ]);
      for (const r of [fac, prod, ev, docs, alerts, holds, plans, verif]) if (r.error) return fail(r.error);
      const products = prod.data ?? [];
      const feis = new Set<string>([s.data.fei_number, ...(fac.data ?? []).map((f) => f.fei_number), ...products.map((p) => p.manufacturer_fei)].filter(Boolean) as string[]);
      // Overdue = a scheduled activity past due, or a signed plan with no completed activity inside its window.
      const v = verif.data ?? [];
      let overdue = v.filter((x) => x.status === "scheduled" && x.due_date && x.due_date < today).length;
      for (const p of plans.data ?? []) {
        const window = FREQUENCY_DAYS[(p.verification_frequency ?? "annual") as keyof typeof FREQUENCY_DAYS];
        const since = addDays(today, -window);
        const current = v.some((x) => x.plan_id === p.id && x.status === "completed" && x.performed_on && x.performed_on >= since && x.result !== "fail");
        const scheduled = v.some((x) => x.plan_id === p.id && x.status === "scheduled" && x.due_date && x.due_date >= today);
        if (!current && !scheduled) overdue++;
      }
      return ok({
        supplier: s.data,
        feiCount: feis.size,
        events: (ev.data ?? []) as FdaEvent[],
        products,
        documents: (docs.data ?? []) as DocumentLite[],
        openAlerts: (alerts.data ?? []).map((a) => ({ severity: a.severity, needsReview: a.match_basis === "firm_name" })),
        supplierHold: (holds.data ?? []).some((h) => h.scope === "supplier"),
        signedPlanProductIds: new Set((plans.data ?? []).map((p) => p.product_id)),
        overdueVerifications: overdue,
      });
    },
    async saveRisk(orgId, supplierId, r) {
      const { error } = await db.from("suppliers").update({
        risk_score: r.breakdown.score, risk_tier: r.breakdown.tier,
        risk_breakdown_json: { ...r.breakdown, status_reasons: r.reasons },
        risk_computed_at: r.breakdown.computedAt, status: r.status,
      }).eq("organization_id", orgId).eq("id", supplierId);
      return error ? fail(error) : ok(undefined);
    },
  };
}

export function createMonitorRepo(db: Db, today: () => string): MonitorRepo {
  const riskRepo = createRiskRepo(db);
  return {
    async listMonitoredSuppliers(orgId, supplierId) {
      let q = db.from("suppliers").select("id,name,country,fei_number,approval_status,last_checked_at")
        .eq("organization_id", orgId).neq("approval_status", "not_required").is("archived_at", null).is("hidden_at", null);
      if (supplierId) q = q.eq("id", supplierId);
      const s = await q;
      if (s.error) return fail(s.error);
      const ids = (s.data ?? []).map((x) => x.id);
      if (!ids.length) return ok([]);
      const [fac, prod] = await Promise.all([
        db.from("supplier_facilities").select("supplier_id,fei_number").eq("organization_id", orgId).in("supplier_id", ids).is("archived_at", null).not("fei_number", "is", null),
        db.from("products").select("supplier_id,manufacturer_fei,fda_product_code,link_status").eq("organization_id", orgId).in("supplier_id", ids).neq("link_status", "archived"),
      ]);
      if (fac.error) return fail(fac.error);
      if (prod.error) return fail(prod.error);
      return ok((s.data ?? []).map((x) => ({
        ...x,
        extraFeis: [...(fac.data ?? []).filter((f) => f.supplier_id === x.id).map((f) => f.fei_number as string),
          ...(prod.data ?? []).filter((p) => p.supplier_id === x.id && p.manufacturer_fei).map((p) => p.manufacturer_fei as string)],
        productCodes: (prod.data ?? []).filter((p) => p.supplier_id === x.id && p.fda_product_code).map((p) => p.fda_product_code as string),
      })));
    },
    async existingEventKeys(orgId, supplierId) {
      const r = await db.from("fda_events").select("source,external_id").eq("organization_id", orgId).eq("supplier_id", supplierId);
      if (r.error) return fail(r.error);
      return ok(new Set((r.data ?? []).map((e) => eventKey(e.source, e.external_id))));
    },
    async insertEvents(orgId, events) {
      const r = await db.from("fda_events")
        .upsert(events.map((e) => ({ ...e, organization_id: orgId })), { onConflict: "organization_id,supplier_id,source,external_id", ignoreDuplicates: true })
        .select("id,source,external_id");
      if (r.error) return fail(r.error);
      return ok(new Map((r.data ?? []).map((e) => [eventKey(e.source, e.external_id), e.id])));
    },
    async insertAlerts(orgId, alerts) {
      const r = await db.from("regulatory_alerts")
        .upsert(alerts.map((a) => ({ ...a, organization_id: orgId })), { onConflict: "organization_id,supplier_id,alert_type,fda_reference_id", ignoreDuplicates: true })
        .select("id");
      if (r.error) return fail(r.error);
      return ok((r.data ?? []).length);
    },
    async patchSupplier(orgId, supplierId, patch) {
      const { error } = await db.from("suppliers").update(patch).eq("organization_id", orgId).eq("id", supplierId);
      return error ? fail(error) : ok(undefined);
    },
    async notify(orgId, items) {
      if (!items.length) return ok(undefined);
      const { error } = await db.from("notifications").insert(items.map((n) => ({ ...n, organization_id: orgId })));
      return error ? fail(error) : ok(undefined);
    },
    async startRun(orgId, trigger) {
      const r = await db.from("monitor_runs").insert({ organization_id: orgId, trigger_source: trigger }).select("id").single();
      return r.error ? fail(r.error) : ok(r.data.id as string);
    },
    async finishRun(orgId, runId, s: MonitorSummary) {
      const { error } = await db.from("monitor_runs").update({
        finished_at: new Date().toISOString(), status: s.status, suppliers_checked: s.suppliers_checked,
        new_events: s.new_events, alerts_created: s.alerts_created, source_errors: s.source_errors,
      }).eq("organization_id", orgId).eq("id", runId);
      return error ? fail(error) : ok(undefined);
    },
    async recomputeRisk(orgId, supplierId) {
      return recomputeSupplierRisk(riskRepo, orgId, supplierId, today());
    },
  };
}
