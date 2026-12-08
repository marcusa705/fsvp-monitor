import { describe, expect, it } from "vitest";
import { classify, evaluateRecords, eventKey } from "@core/alert-rules.ts";
import type { FdaRecord } from "@core/fda-source.ts";

const today = "2026-12-08";
const rec = (r: Partial<FdaRecord>): FdaRecord => ({
  source: "inspection", external_id: crypto.randomUUID(), event_date: "2026-11-01", classification: null, summary: "s", title: "t",
  url: null, severity: "low", needs_match_review: false, matched_fei: "3009377412", firm_name: null, country: null, product_code: null, is_active: true, details: {}, ...r,
});
const supplier = { id: "s1", approval_status: "approved" };

describe("alert rules", () => {
  it("classifies each FDA source", () => {
    expect(classify(rec({ source: "import_alert" }))).toEqual({ type: "import_alert", severity: "critical" });
    expect(classify(rec({ source: "import_alert", matched_fei: null }))).toEqual({ type: "import_alert_product", severity: "high" });
    expect(classify(rec({ source: "warning_letter" }))?.severity).toBe("critical");
    expect(classify(rec({ source: "recall", classification: "Class II" }))).toEqual({ type: "recall", severity: "high" });
    expect(classify(rec({ source: "inspection", classification: "OAI" }))?.type).toBe("inspection_oai");
    expect(classify(rec({ source: "inspection", classification: "VAI" }))?.severity).toBe("medium");
    expect(classify(rec({ source: "inspection", classification: "NAI" }))).toBeNull();
    expect(classify(rec({ source: "import_refusal", needs_match_review: true }))?.severity).toBe("high");
  });

  it("new DWPE listing: alert + watch + re-evaluation (1.505(c))", () => {
    const out = evaluateRecords({ supplier, records: [rec({ source: "import_alert", external_id: "IA-16-129:3009377412", title: "Import Alert 16-129 listing (DWPE)" })], existingEventKeys: new Set(), baseline: false, today });
    expect(out.events).toHaveLength(1);
    expect(out.alerts.map((a) => a.alert_type)).toEqual(["import_alert", "reevaluation_required"]);
    expect(out.supplierPatch).toMatchObject({ approval_status: "watch", reevaluation_required: true });
  });

  it("deduplicates against stored events and within the batch", () => {
    const r = rec({ source: "citation", external_id: "X" });
    const out = evaluateRecords({ supplier, records: [r, { ...r }], existingEventKeys: new Set([eventKey("citation", "Y")]), baseline: false, today });
    expect(out.events).toHaveLength(1);
    const again = evaluateRecords({ supplier, records: [r], existingEventKeys: new Set([eventKey("citation", "X")]), baseline: false, today });
    expect(again.events).toHaveLength(0);
    expect(again.alerts).toHaveLength(0);
  });

  it("baseline run stores history but only alerts recent medium+ findings", () => {
    const out = evaluateRecords({
      supplier, baseline: true, today, existingEventKeys: new Set(),
      records: [
        rec({ source: "import_refusal", event_date: "2019-01-01" }),            // old → event only
        rec({ source: "inspection", classification: "NAI" }),                  // NAI → event only
        rec({ source: "citation", event_date: "2026-03-01", title: "483" }),   // recent medium → alert
      ],
    });
    expect(out.events).toHaveLength(3);
    expect(out.alerts.map((a) => a.title)).toEqual(["483 (history)"]);
    expect(out.supplierPatch).toEqual({});
  });

  it("name matches alert but never change supplier status", () => {
    const out = evaluateRecords({ supplier, records: [rec({ source: "warning_letter", needs_match_review: true, matched_fei: "999" })], existingEventKeys: new Set(), baseline: false, today });
    expect(out.alerts).toHaveLength(1);
    expect(out.alerts[0].match_basis).toBe("firm_name");
    expect(out.supplierPatch).toEqual({});
  });

  it("does not downgrade a supplier that is not approved", () => {
    const out = evaluateRecords({ supplier: { id: "s1", approval_status: "pending" }, records: [rec({ source: "warning_letter" })], existingEventKeys: new Set(), baseline: false, today });
    expect(out.supplierPatch.approval_status).toBeUndefined();
    expect(out.supplierPatch.reevaluation_required).toBe(true);
  });
});
