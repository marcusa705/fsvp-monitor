/**
 * Recompute and persist a supplier's risk score + compliance status.
 * Storage is abstracted behind RiskRepo (Supabase implementation in supabase-repo.ts).
 */
import type { ApprovalStatus, DocumentLite, FdaEvent, FdaRegStatus, ProductLite, SupplierStatus } from "./types.ts";
import { computeRiskScore, type RiskBreakdown } from "./risk-scoring.ts";
import { deriveSupplierStatus } from "./compliance.ts";
import { ok, type Result } from "./result.ts";

export interface RiskContext {
  supplier: {
    id: string;
    approval_status: ApprovalStatus;
    fda_reg_status: FdaRegStatus;
    import_alert_checked_at: string | null;
    reevaluation_required: boolean;
    next_evaluation_due: string | null;
  };
  feiCount: number;
  events: FdaEvent[];
  products: (ProductLite & { fsvp_pathway: string | null })[];
  documents: DocumentLite[];
  openAlerts: { severity: string; needsReview: boolean }[];
  supplierHold: boolean;
  signedPlanProductIds: Set<string>;
  overdueVerifications: number;
}

export interface RiskRepo {
  loadRiskContext(orgId: string, supplierId: string, today: string): Promise<Result<RiskContext>>;
  saveRisk(orgId: string, supplierId: string, r: { breakdown: RiskBreakdown; status: SupplierStatus; reasons: string[] }): Promise<Result<void>>;
}

export interface RiskOutcome {
  breakdown: RiskBreakdown;
  status: SupplierStatus;
  reasons: string[];
}

export function evaluateRiskContext(ctx: RiskContext, today: string): RiskOutcome {
  const breakdown = computeRiskScore({
    today,
    events: ctx.events,
    feiCount: ctx.feiCount,
    importAlertCheckedAt: ctx.supplier.import_alert_checked_at,
    fdaRegStatus: ctx.supplier.fda_reg_status,
    products: ctx.products,
    documents: ctx.documents,
  });
  const { status, reasons } = deriveSupplierStatus({
    approvalStatus: ctx.supplier.approval_status,
    riskTier: breakdown.tier,
    risk: breakdown,
    reevaluationRequired: ctx.supplier.reevaluation_required,
    nextEvaluationDue: ctx.supplier.next_evaluation_due,
    openAlerts: ctx.openAlerts,
    supplierHold: ctx.supplierHold,
    activeProducts: ctx.products.filter((p) => p.link_status !== "archived").map((p) => ({ id: p.id, pathway: p.fsvp_pathway })),
    signedPlanProductIds: ctx.signedPlanProductIds,
    overdueVerifications: ctx.overdueVerifications,
    today,
  });
  return { breakdown, status, reasons };
}

export async function recomputeSupplierRisk(repo: RiskRepo, orgId: string, supplierId: string, today: string): Promise<Result<RiskOutcome>> {
  const ctx = await repo.loadRiskContext(orgId, supplierId, today);
  if (!ctx.ok) return ctx;
  const outcome = evaluateRiskContext(ctx.value, today);
  const saved = await repo.saveRisk(orgId, supplierId, outcome);
  if (!saved.ok) return saved;
  return ok(outcome);
}
