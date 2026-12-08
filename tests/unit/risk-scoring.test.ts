import { describe, expect, it } from "vitest";
import { auditGradeRisk, computeRiskScore, RISK_WEIGHTS, tierFor, type RiskInput } from "@core/risk-scoring.ts";
import type { DocumentLite, FdaEvent, ProductLite } from "@core/types.ts";

const today = "2026-12-08";
const product = (p: Partial<ProductLite> = {}): ProductLite => ({ id: "p1", supplier_id: "s1", name: "Olive oil", hazard_category: "oils_fats", is_rte: false, link_status: "approved", ...p });
const doc = (d: Partial<DocumentLite>): DocumentLite => ({ id: crypto.randomUUID(), supplier_id: "s1", doc_type: "coa", status: "active", issue_date: "2026-01-01", expiry_date: null, ...d });
const fullDocs = (): DocumentLite[] => [
  doc({ doc_type: "food_safety_plan" }),
  doc({ doc_type: "gfsi_certificate", gfsi_scheme: "BRCGS", audit_grade: "AA", expiry_date: "2027-06-01" }),
  doc({ doc_type: "fda_registration_verification", expiry_date: "2027-12-31" }),
  doc({ doc_type: "coa" }),
];
const base = (o: Partial<RiskInput> = {}): RiskInput => ({
  today, events: [], feiCount: 1, importAlertCheckedAt: "2026-11-01", fdaRegStatus: "Active", products: [product()], documents: fullDocs(), ...o,
});

describe("risk scoring", () => {
  it("weights sum to 1", () => {
    expect(Object.values(RISK_WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });

  it("is deterministic and explains every point", () => {
    const a = computeRiskScore(base());
    const b = computeRiskScore(base());
    expect(a.score).toBe(b.score);
    const sum = a.components.reduce((s, c) => s + c.points, 0);
    expect(Math.abs(sum - a.weightedScore)).toBeLessThan(0.3);
    for (const c of a.components) expect(c.factors.reduce((s, f) => s + f.points, 0)).toBeCloseTo(c.points, 0);
  });

  it("clean olive-oil supplier with BRCGS AA scores Low", () => {
    const r = computeRiskScore(base());
    // product 0.25*0.25=6.25, audit 0.05*0.2=1, enforcement 0, docs 0
    expect(r.score).toBe(7.3);
    expect(r.tier).toBe("Low");
    expect(r.overrides).toEqual([]);
  });

  it("confirmed active import alert floors the score at Critical", () => {
    const events: FdaEvent[] = [{ supplier_id: "s1", source: "import_alert", external_id: "IA-16-129", event_date: "2026-10-01", classification: "DWPE", summary: null, needs_match_review: false, is_active: true }];
    const r = computeRiskScore(base({ events }));
    expect(r.score).toBeGreaterThanOrEqual(75);
    expect(r.tier).toBe("Critical");
    expect(r.overrides[0].floor).toBe(75);
  });

  it("an UNCONFIRMED name match does not trigger floors", () => {
    const events: FdaEvent[] = [{ supplier_id: "s1", source: "warning_letter", external_id: "WL1", event_date: "2026-10-01", classification: "Warning Letter", summary: null, needs_match_review: true }];
    const r = computeRiskScore(base({ events }));
    expect(r.overrides).toEqual([]);
    expect(r.components[0].risk).toBeGreaterThan(0); // still visible in enforcement
  });

  it("rejected matches are ignored entirely", () => {
    const events: FdaEvent[] = [{ supplier_id: "s1", source: "warning_letter", external_id: "WL1", event_date: "2026-10-01", classification: null, summary: null, match_rejected: true }];
    expect(computeRiskScore(base({ events })).score).toBe(computeRiskScore(base()).score);
  });

  it("recent warning letter floors at High; old one does not", () => {
    const wl = (date: string): FdaEvent[] => [{ supplier_id: "s1", source: "warning_letter", external_id: "WL", event_date: date, classification: "Warning Letter", summary: null }];
    expect(computeRiskScore(base({ events: wl("2026-06-01") })).tier).toBe("High");
    expect(computeRiskScore(base({ events: wl("2019-06-01") })).overrides).toEqual([]);
  });

  it("seafood + RTE + SAHCODHA raises product risk to the cap", () => {
    const r = computeRiskScore(base({ products: [product({ hazard_category: "seafood", is_rte: true, sahcodha: true })] }));
    const p = r.components.find((c) => c.key === "product")!;
    expect(p.risk).toBe(1);
  });

  it("missing and expired documents are penalised; pending review does not count as valid", () => {
    const docs = [doc({ doc_type: "gfsi_certificate", gfsi_scheme: "SQF", audit_grade: "Excellent", expiry_date: "2026-01-01" }), doc({ doc_type: "coa", status: "pending_review" })];
    const r = computeRiskScore(base({ documents: docs }));
    const d = r.components.find((c) => c.key === "documents")!;
    expect(d.factors.map((f) => f.label)).toEqual([
      "Missing: Supplier food safety / HACCP plan",
      "Expired: Third-party audit or GFSI certificate",
      "Missing: FDA registration verification",
      "Missing: Certificate of Analysis / lab results",
    ]);
    expect(d.factors[3].detail).toMatch(/waiting for review/);
    expect(d.risk).toBeCloseTo(0.85, 5);
    expect(r.components.find((c) => c.key === "audit")!.risk).toBe(0.8);
  });

  it("voided documents never count", () => {
    const docs = fullDocs().map((d) => ({ ...d, voided_at: "2026-12-01" }));
    expect(computeRiskScore(base({ documents: docs })).components.find((c) => c.key === "audit")!.risk).toBe(1);
  });

  it("expiring within 30 days adds a small penalty", () => {
    const docs = fullDocs();
    docs[1] = { ...docs[1], expiry_date: "2026-12-20" };
    const d = computeRiskScore(base({ documents: docs })).components.find((c) => c.key === "documents")!;
    expect(d.factors[0].label).toMatch(/^Expiring within 30 days/);
    expect(d.risk).toBe(0.05);
  });

  it("registration lapse floors at High", () => {
    expect(computeRiskScore(base({ fdaRegStatus: "Expired" })).tier).toBe("High");
  });

  it("tier boundaries", () => {
    expect([0, 24.9, 25, 49.9, 50, 74.9, 75, 100].map(tierFor)).toEqual(["Low", "Low", "Medium", "Medium", "High", "High", "Critical", "Critical"]);
  });

  it("interprets audit grades per scheme", () => {
    expect(auditGradeRisk("BRCGS", "AA", null).risk).toBe(0.05);
    expect(auditGradeRisk("BRCGS", "B", null).risk).toBe(0.15);
    expect(auditGradeRisk("BRCGS", "D", null).risk).toBe(0.6);
    expect(auditGradeRisk("SQF", null, 97).risk).toBe(0.05);
    expect(auditGradeRisk("SQF", null, 72).risk).toBe(0.3);
    expect(auditGradeRisk("IFS", "Higher level", null).risk).toBe(0.05);
    expect(auditGradeRisk("ISO_22000", null, 99).risk).toBe(0.55); // not GFSI-benchmarked
    expect(auditGradeRisk("FSSC_22000", null, null).risk).toBe(0.2);
  });

  it("no products is treated as medium product risk, not zero", () => {
    expect(computeRiskScore(base({ products: [] })).components.find((c) => c.key === "product")!.risk).toBe(0.5);
  });
});
