/** RiskRepo over plain SQL (pg) — mirrors createRiskRepo in supabase-repo.ts. Used by tests and the Vettly 1 migration. */
import type { RiskContext, RiskRepo } from "../../supabase/functions/_shared/core/risk-service.ts";
import { ok, type Result } from "../../supabase/functions/_shared/core/result.ts";
import { FREQUENCY_DAYS } from "../../supabase/functions/_shared/core/hazard-analysis.ts";
import { addDays } from "../../supabase/functions/_shared/core/dates.ts";
import type pg from "pg";

type Q = (sql: string, params?: unknown[]) => Promise<pg.QueryResult>;

export function pgRiskRepo(q: Q): RiskRepo {
  return {
    async loadRiskContext(orgId, supplierId, today): Promise<Result<RiskContext>> {
      const one = async (sql: string) => (await q(sql, [orgId, supplierId])).rows;
      const [s] = await one("select id, approval_status, fda_reg_status, import_alert_checked_at, reevaluation_required, next_evaluation_due::text, fei_number from suppliers where organization_id=$1 and id=$2");
      const fac = await one("select fei_number from supplier_facilities where organization_id=$1 and supplier_id=$2 and archived_at is null");
      const products = await one("select id, supplier_id, name, hazard_category, is_rte, fda_product_code, sahcodha, link_status, manufacturer_fei, fsvp_pathway from products where organization_id=$1 and supplier_id=$2");
      const events = await one("select supplier_id, source, external_id, event_date::text, classification, summary, needs_match_review, match_rejected, is_active from fda_events where organization_id=$1 and supplier_id=$2");
      const docs = await one("select id, supplier_id, product_id, doc_type, status, issue_date::text, expiry_date::text, gfsi_scheme, audit_grade, audit_score::float8 as audit_score, certifying_body, voided_at from compliance_documents where organization_id=$1 and supplier_id=$2");
      const alerts = await one("select severity, match_basis from regulatory_alerts where organization_id=$1 and supplier_id=$2 and status <> 'resolved'");
      const holds = await one("select scope from lot_holds where organization_id=$1 and supplier_id=$2 and status='held'");
      const plans = await one("select id, product_id, verification_frequency from fsvp_plans where organization_id=$1 and supplier_id=$2 and status='signed'");
      const verif = await one("select plan_id, status, due_date::text, performed_on::text, result from verification_activities where organization_id=$1 and supplier_id=$2 and voided_at is null");
      let overdue = verif.filter((x) => x.status === "scheduled" && x.due_date && x.due_date < today).length;
      for (const p of plans) {
        const since = addDays(today, -FREQUENCY_DAYS[(p.verification_frequency ?? "annual") as keyof typeof FREQUENCY_DAYS]);
        const current = verif.some((x) => x.plan_id === p.id && x.status === "completed" && x.performed_on >= since && x.result !== "fail");
        const scheduled = verif.some((x) => x.plan_id === p.id && x.status === "scheduled" && x.due_date >= today);
        if (!current && !scheduled) overdue++;
      }
      const feis = new Set([s.fei_number, ...fac.map((f) => f.fei_number), ...products.map((p) => p.manufacturer_fei)].filter(Boolean));
      return ok({
        supplier: s, feiCount: feis.size, events, products, documents: docs,
        openAlerts: alerts.map((a) => ({ severity: a.severity, needsReview: a.match_basis === "firm_name" })),
        supplierHold: holds.some((h) => h.scope === "supplier"),
        signedPlanProductIds: new Set(plans.map((p) => p.product_id)), overdueVerifications: overdue,
      } as RiskContext);
    },
    async saveRisk(orgId, supplierId, r) {
      await q("update suppliers set risk_score=$3, risk_tier=$4, risk_breakdown_json=$5, risk_computed_at=now(), status=$6 where organization_id=$1 and id=$2",
        [orgId, supplierId, r.breakdown.score, r.breakdown.tier, JSON.stringify({ ...r.breakdown, status_reasons: r.reasons }), r.status]);
      return ok(undefined);
    },
  };
}

