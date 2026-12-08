/**
 * Supplier compliance status (roster badge), import "green light" readiness
 * (Vettly 1 greenlight page) and the five-pillar FSVP readiness score.
 * All pure and unit-tested.
 */
import type { ApprovalStatus, DocumentLite, FdaRegStatus, ProductLite, RiskTier, SupplierStatus, VerificationFrequency } from "./types.ts";
import type { RiskBreakdown } from "./risk-scoring.ts";
import { daysBetween } from "./dates.ts";
import { FREQUENCY_DAYS } from "./hazard-analysis.ts";

// ---------------------------------------------------------------------------
// Compliance status
// ---------------------------------------------------------------------------
export interface StatusInput {
  approvalStatus: ApprovalStatus;
  riskTier: RiskTier;
  risk: RiskBreakdown;
  reevaluationRequired: boolean;
  nextEvaluationDue: string | null;
  openAlerts: { severity: string; needsReview: boolean }[];
  supplierHold: boolean;
  activeProducts: { id: string; pathway: string | null }[];
  signedPlanProductIds: Set<string>;
  overdueVerifications: number;
  today: string;
}

export function deriveSupplierStatus(i: StatusInput): { status: SupplierStatus; reasons: string[] } {
  if (i.approvalStatus === "not_required") return { status: "Compliant", reasons: ["FSVP not required for this supplier"] };
  const high: string[] = [];
  if (i.riskTier === "High" || i.riskTier === "Critical") high.push(`Risk tier ${i.riskTier}`);
  if (i.approvalStatus === "hold") high.push("Supplier is on hold");
  if (i.supplierHold) high.push("Active supplier-wide hold");
  if (i.openAlerts.some((a) => a.severity === "critical" && !a.needsReview)) high.push("Open critical FDA alert");
  if (high.length) return { status: "High_Risk", reasons: high };

  const action: string[] = [];
  if (i.reevaluationRequired) action.push("Re-evaluation required");
  if (i.nextEvaluationDue && i.nextEvaluationDue < i.today) action.push("Supplier evaluation overdue");
  const docs = i.risk.components.find((c) => c.key === "documents");
  for (const f of docs?.factors ?? []) if (/^(Missing|Expired)/.test(f.label)) action.push(f.label);
  if (i.openAlerts.some((a) => a.severity === "critical" || a.severity === "high")) action.push("Open FDA alerts to review");
  const needPlan = i.activeProducts.filter((p) => (p.pathway ?? "full") === "full" && !i.signedPlanProductIds.has(p.id));
  if (needPlan.length) action.push(`${needPlan.length} product(s) without a signed FSVP plan`);
  if (i.overdueVerifications > 0) action.push(`${i.overdueVerifications} verification activit${i.overdueVerifications === 1 ? "y" : "ies"} overdue`);
  if (action.length) return { status: "Action_Required", reasons: action };

  if (i.approvalStatus === "pending") return { status: "Pending", reasons: ["Awaiting supplier evaluation and approval"] };
  return { status: "Compliant", reasons: [] };
}

// ---------------------------------------------------------------------------
// Import green light for one supplier + product
// ---------------------------------------------------------------------------
export type Light = "go" | "caution" | "stop";

export interface GreenLightInput {
  supplier: { approval_status: ApprovalStatus; reevaluation_required: boolean; fda_reg_status: FdaRegStatus };
  product: ProductLite & { link_status: string; fsvp_pathway: string | null };
  signedPlan: { next_review_date: string | null } | null;
  holds: { scope: "lot" | "product" | "supplier"; product_id: string | null; lot_number: string | null }[];
  openAlerts: { severity: string; needsReview: boolean }[];
  documents: DocumentLite[];
  verificationDue: string | null;
  today: string;
}

export function importGreenLight(i: GreenLightInput): { light: Light; blockers: string[]; warnings: string[] } {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const s = i.supplier;
  if (!["approved", "conditional"].includes(s.approval_status)) blockers.push(`Supplier approval is "${s.approval_status}"`);
  if (s.approval_status === "conditional") warnings.push("Supplier is conditionally approved");
  if (s.reevaluation_required) blockers.push("Supplier re-evaluation required");
  if (s.fda_reg_status === "Expired" || s.fda_reg_status === "Not_Registered") blockers.push("FDA food facility registration not active");
  if (s.fda_reg_status === "Unverified") warnings.push("FDA registration not verified");
  if (i.product.link_status === "on_hold") blockers.push("Product is on hold");
  if (i.product.link_status === "archived") blockers.push("Product is archived");
  if (i.product.link_status === "pending") warnings.push("Product link not yet approved");
  const pathway = i.product.fsvp_pathway ?? "full";
  if (pathway === "full") {
    if (!i.signedPlan) blockers.push("No signed FSVP plan for this product");
    else if (i.signedPlan.next_review_date && i.signedPlan.next_review_date < i.today) warnings.push("FSVP plan review overdue");
  }
  for (const h of i.holds) {
    if (h.scope === "supplier") blockers.push("Supplier-wide hold in place");
    else if (h.product_id === i.product.id) blockers.push(h.scope === "lot" ? `Lot ${h.lot_number} on hold` : "Product-level hold in place");
  }
  const confirmedCritical = i.openAlerts.filter((a) => a.severity === "critical" && !a.needsReview).length;
  if (confirmedCritical) blockers.push(`${confirmedCritical} open critical FDA alert(s)`);
  const toReview = i.openAlerts.filter((a) => a.needsReview).length;
  if (toReview) warnings.push(`${toReview} FDA name match(es) to confirm`);
  const active = i.documents.filter((d) => d.status === "active" && !d.voided_at);
  const expired = active.filter((d) => d.expiry_date && d.expiry_date < i.today);
  const expiring = active.filter((d) => d.expiry_date && d.expiry_date >= i.today && daysBetween(i.today, d.expiry_date) <= 30);
  if (expired.length) warnings.push(`${expired.length} expired document(s)`);
  if (expiring.length) warnings.push(`${expiring.length} document(s) expiring within 30 days`);
  if (i.verificationDue && i.verificationDue < i.today) warnings.push("Verification activity overdue");
  const light: Light = blockers.length ? "stop" : warnings.length ? "caution" : "go";
  return { light, blockers, warnings };
}

// ---------------------------------------------------------------------------
// Five FSVP pillars (dashboard)
// ---------------------------------------------------------------------------
export const REQUIRED_PROCEDURES = [
  "hazard_analysis", "supplier_evaluation", "supplier_approval", "verification_activities",
  "corrective_actions", "reevaluation", "importer_identification", "recordkeeping",
] as const;

export interface ReadinessInput {
  today: string;
  procedures: { procedure_key: string; status: string; review_due: string | null }[];
  activeSuppliers: { id: string; approval_status: ApprovalStatus }[];
  activeProducts: { id: string; supplier_id: string; fsvp_pathway: string | null; pathway_reason: string | null }[];
  signedPlans: { id: string; product_id: string; hazard_count: number; verification_frequency: VerificationFrequency | null }[];
  signedEvaluations: { supplier_id: string; evaluation_date: string; voided: boolean }[];
  completedVerifications: { plan_id: string | null; performed_on: string; result: string | null; voided: boolean }[];
  capas: { status: string; due_date: string | null; voided: boolean }[];
}

export interface Pillar {
  key: string;
  label: string;
  percent: number;
  done: number;
  total: number;
  hint: string;
}

const pct = (done: number, total: number) => (total === 0 ? 100 : Math.round((done / total) * 100));

export function computeReadiness(i: ReadinessInput): { overall: number; pillars: Pillar[] } {
  const approvedProcs = new Set(
    i.procedures.filter((p) => p.status === "approved" && (!p.review_due || p.review_due >= i.today)).map((p) => p.procedure_key),
  );
  const p1done = REQUIRED_PROCEDURES.filter((k) => approvedProcs.has(k)).length;

  const planByProduct = new Map(i.signedPlans.map((p) => [p.product_id, p]));
  const productsCovered = i.activeProducts.filter((p) => {
    const pathway = p.fsvp_pathway ?? "full";
    if (pathway !== "full") return !!p.pathway_reason;
    return (planByProduct.get(p.id)?.hazard_count ?? 0) > 0;
  }).length;

  const covered = i.activeSuppliers.filter((s) => s.approval_status !== "not_required");
  const evaluated = covered.filter(
    (s) =>
      ["approved", "conditional"].includes(s.approval_status) &&
      i.signedEvaluations.some((e) => e.supplier_id === s.id && !e.voided && daysBetween(e.evaluation_date, i.today) <= 3 * 365 + 1),
  ).length;

  const verified = i.signedPlans.filter((p) => {
    const window = FREQUENCY_DAYS[p.verification_frequency ?? "annual"];
    return i.completedVerifications.some(
      (v) => v.plan_id === p.id && !v.voided && v.result !== "fail" && daysBetween(v.performed_on, i.today) <= window,
    );
  }).length;

  const capas = i.capas.filter((c) => !c.voided);
  const capaOk = capas.filter((c) => c.status === "closed" || !c.due_date || c.due_date >= i.today).length;

  const pillars: Pillar[] = [
    { key: "procedures", label: "Written FSVP Procedures", done: p1done, total: REQUIRED_PROCEDURES.length, percent: pct(p1done, REQUIRED_PROCEDURES.length), hint: "Approved, in-date written procedures (21 CFR 1.502)" },
    { key: "hazard_analysis", label: "Hazard Analysis per Product", done: productsCovered, total: i.activeProducts.length, percent: pct(productsCovered, i.activeProducts.length), hint: "Products with a signed hazard analysis, or a documented exemption pathway" },
    { key: "evaluation", label: "Supplier Evaluation & Approval", done: evaluated, total: covered.length, percent: pct(evaluated, covered.length), hint: "Approved suppliers with a QI-signed evaluation in the last 3 years (1.505)" },
    { key: "verification", label: "Verification Activities", done: verified, total: i.signedPlans.length, percent: pct(verified, i.signedPlans.length), hint: "Signed plans with a passing verification inside their frequency window (1.506)" },
    { key: "corrective_actions", label: "Corrective Actions", done: capaOk, total: capas.length, percent: pct(capaOk, capas.length), hint: "CAPAs closed or on schedule (1.508)" },
  ];
  const overall = Math.round(pillars.reduce((s, p) => s + p.percent, 0) / pillars.length);
  return { overall, pillars };
}
