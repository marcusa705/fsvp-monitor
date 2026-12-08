import { describe, expect, it } from "vitest";
import { validateHazardAnalysis, validateVerificationChoice, verificationGuidance, type Hazard, type HazardAnalysis } from "@core/hazard-analysis.ts";
import { computeReadiness, deriveSupplierStatus, importGreenLight, type GreenLightInput } from "@core/compliance.ts";
import { computeRiskScore } from "@core/risk-scoring.ts";

const hz = (h: Partial<Hazard>): Hazard => ({ id: crypto.randomUUID(), kind: "biological", hazard: "Salmonella", severity: 5, likelihood: 3, sahcodha: false, requires_control: true, controlled_by: "supplier", rationale: "Known hazard in raw spices", ...h });
const ha = (hazards: Hazard[]): HazardAnalysis => ({ hazards, factors_considered: ["raw_materials"] });
const complete = (extra: Hazard[] = []) => ha([hz({}), hz({ kind: "chemical", chemical_subtype: "pesticide", hazard: "Pesticide residue", sahcodha: false, severity: 2, likelihood: 2, requires_control: false, controlled_by: "not_applicable" }), hz({ kind: "physical", hazard: "Stones", severity: 2, likelihood: 2, requires_control: false, controlled_by: "not_applicable" }), ...extra]);

describe("hazard analysis validation", () => {
  it("requires all three hazard kinds, rationale and factors", () => {
    const e = validateHazardAnalysis({ hazards: [hz({ rationale: "" })], factors_considered: [] });
    expect(Object.keys(e)).toEqual(expect.arrayContaining(["kinds.chemical", "kinds.physical", "hazards.0.rationale", "factors_considered"]));
    expect(validateHazardAnalysis(complete())).toEqual({});
  });
  it("a SAHCODHA hazard must require control", () => {
    expect(validateHazardAnalysis(complete([hz({ sahcodha: true, requires_control: false })]))).toHaveProperty("hazards.3.requires_control");
  });
});

describe("verification guidance (21 CFR 1.506)", () => {
  it("SAHCODHA controlled by supplier → annual onsite audit default", () => {
    const g = verificationGuidance(complete([hz({ sahcodha: true })]));
    expect(g).toMatchObject({ defaultType: "onsite_audit", defaultFrequency: "annual", requiresSupplierVerification: true });
  });
  it("choosing another activity for SAHCODHA needs ≥ 40 chars of written determination", () => {
    const analysis = complete([hz({ sahcodha: true })]);
    expect(validateVerificationChoice(analysis, { type: "sampling_testing", frequency: "per_shipment", justification: "lot testing" })).toHaveProperty("verification_justification");
    expect(validateVerificationChoice(analysis, { type: "sampling_testing", frequency: "per_shipment", justification: "Every lot is tested by an ISO 17025 lab for Salmonella (n=60, 25g) before release." })).toEqual({});
  });
  it("hazards controlled by importer/customer → 1.507 customer control", () => {
    expect(verificationGuidance(ha([hz({ controlled_by: "customer" })])).suggestedPathway).toBe("customer_control");
  });
});

const risk = computeRiskScore({ today: "2026-12-08", events: [], feiCount: 1, importAlertCheckedAt: "x", fdaRegStatus: "Active", products: [], documents: [] });
const statusBase = { approvalStatus: "approved" as const, riskTier: "Low" as const, risk: { ...risk, components: risk.components.map((c) => c.key === "documents" ? { ...c, factors: [] } : c) }, reevaluationRequired: false, nextEvaluationDue: "2028-01-01", openAlerts: [], supplierHold: false, activeProducts: [{ id: "p1", pathway: "full" }], signedPlanProductIds: new Set(["p1"]), overdueVerifications: 0, today: "2026-12-08" };

describe("supplier compliance status", () => {
  it("Compliant when nothing is open", () => expect(deriveSupplierStatus(statusBase).status).toBe("Compliant"));
  it("High_Risk on critical tier or confirmed critical alert", () => {
    expect(deriveSupplierStatus({ ...statusBase, riskTier: "Critical" }).status).toBe("High_Risk");
    expect(deriveSupplierStatus({ ...statusBase, openAlerts: [{ severity: "critical", needsReview: false }] }).status).toBe("High_Risk");
    expect(deriveSupplierStatus({ ...statusBase, openAlerts: [{ severity: "critical", needsReview: true }] }).status).toBe("Action_Required");
  });
  it("Action_Required lists reasons", () => {
    const r = deriveSupplierStatus({ ...statusBase, reevaluationRequired: true, signedPlanProductIds: new Set() });
    expect(r.status).toBe("Action_Required");
    expect(r.reasons).toEqual(["Re-evaluation required", "1 product(s) without a signed FSVP plan"]);
  });
  it("Pending for unapproved suppliers with nothing else wrong; not_required is exempt", () => {
    expect(deriveSupplierStatus({ ...statusBase, approvalStatus: "pending" }).status).toBe("Pending");
    expect(deriveSupplierStatus({ ...statusBase, approvalStatus: "not_required", riskTier: "Critical" }).status).toBe("Compliant");
  });
});

describe("import green light", () => {
  const base: GreenLightInput = {
    supplier: { approval_status: "approved", reevaluation_required: false, fda_reg_status: "Active" },
    product: { id: "p1", supplier_id: "s1", name: "Quinoa", hazard_category: "grains_cereals", is_rte: false, link_status: "approved", fsvp_pathway: "full" },
    signedPlan: { next_review_date: "2027-06-01" }, holds: [], openAlerts: [], documents: [], verificationDue: null, today: "2026-12-08",
  };
  it("go when everything is in place", () => expect(importGreenLight(base).light).toBe("go"));
  it("stop without a signed plan, on hold, or with a lot hold", () => {
    expect(importGreenLight({ ...base, signedPlan: null }).light).toBe("stop");
    expect(importGreenLight({ ...base, holds: [{ scope: "lot", product_id: "p1", lot_number: "L7" }] }).blockers).toContain("Lot L7 on hold");
    expect(importGreenLight({ ...base, supplier: { ...base.supplier, approval_status: "watch" } }).light).toBe("stop");
  });
  it("exempt pathways do not need a plan", () => {
    expect(importGreenLight({ ...base, signedPlan: null, product: { ...base.product, fsvp_pathway: "customer_control" } }).light).toBe("go");
  });
  it("caution for conditional approval and expiring documents", () => {
    const r = importGreenLight({ ...base, supplier: { ...base.supplier, approval_status: "conditional" }, documents: [{ id: "d", supplier_id: "s1", doc_type: "coa", status: "active", issue_date: "2026-01-01", expiry_date: "2026-12-20" }] });
    expect(r.light).toBe("caution");
    expect(r.warnings).toHaveLength(2);
  });
});

describe("five-pillar readiness", () => {
  it("computes each pillar and the mean", () => {
    const r = computeReadiness({
      today: "2026-12-08",
      procedures: [{ procedure_key: "hazard_analysis", status: "approved", review_due: null }, { procedure_key: "recordkeeping", status: "approved", review_due: "2026-01-01" }],
      activeSuppliers: [{ id: "s1", approval_status: "approved" }, { id: "s2", approval_status: "pending" }, { id: "s3", approval_status: "not_required" }],
      activeProducts: [{ id: "p1", supplier_id: "s1", fsvp_pathway: "full", pathway_reason: null }, { id: "p2", supplier_id: "s2", fsvp_pathway: "customer_control", pathway_reason: "Customer cooks" }],
      signedPlans: [{ id: "pl1", product_id: "p1", hazard_count: 3, verification_frequency: "annual" }],
      signedEvaluations: [{ supplier_id: "s1", evaluation_date: "2025-01-01", voided: false }],
      completedVerifications: [{ plan_id: "pl1", performed_on: "2026-06-01", result: "pass", voided: false }],
      capas: [{ status: "open", due_date: "2026-01-01", voided: false }, { status: "closed", due_date: null, voided: false }],
    });
    expect(r.pillars.map((p) => p.percent)).toEqual([13, 100, 50, 100, 50]);
    expect(r.overall).toBe(63);
  });
  it("empty organisation is 100% except procedures", () => {
    const r = computeReadiness({ today: "2026-12-08", procedures: [], activeSuppliers: [], activeProducts: [], signedPlans: [], signedEvaluations: [], completedVerifications: [], capas: [] });
    expect(r.pillars[0].percent).toBe(0);
  });
});
