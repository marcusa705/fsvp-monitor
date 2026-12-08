import { describe, expect, it, vi } from "vitest";
import { buildConfirmation, coerceExtractedValues, MockDocumentExtractor, OpenAIDocumentExtractor, suggestExpiry, type ConfirmInput, type ExtractionResult } from "@core/extraction.ts";

const today = "2026-12-08";
const ai: ExtractionResult = {
  values: { doc_type: "gfsi_certificate", issue_date: "2026-01-10", expiry_date: "2027-01-09", certifying_body: "SGS", facility_name: "Plant 1", audit_score: null, audit_grade: "AA", gfsi_scheme: "BRCGS", reference_no: "C-1", language: "English" },
  confidence: { doc_type: 0.95, issue_date: 0.9, expiry_date: 0.55, certifying_body: 0.9, audit_grade: 0.8, gfsi_scheme: 0.9 },
  warnings: ["scan"], provider: "openai", model: "gpt-4.1", extracted_at: "2026-12-08T00:00:00Z",
};
const human = (o: Partial<ConfirmInput> = {}): ConfirmInput => ({ ...ai.values, title: "BRCGS certificate 2026", product_id: null, has_english_translation: true, ...o });

describe("extraction → human confirmation", () => {
  it("records accepted / edited / manual per field and flags low-confidence accepts", () => {
    const r = buildConfirmation(ai, human({ issue_date: "2026-01-11", audit_score: 98 }), today);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.diff.fields.doc_type?.origin).toBe("accepted");
    expect(r.value.diff.fields.issue_date?.origin).toBe("edited");
    expect(r.value.diff.fields.audit_score?.origin).toBe("manual");
    expect(r.value.diff.low_confidence_accepted).toEqual(["expiry_date"]);
    expect(r.value.patch.status).toBe("active");
  });

  it("refuses incomplete or inconsistent confirmations with field errors", () => {
    const r = buildConfirmation(ai, human({ issue_date: null, expiry_date: "2020-01-01", certifying_body: null, gfsi_scheme: null, title: "" }), today);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("VALIDATION");
    expect(Object.keys(r.error.fieldErrors!).sort()).toEqual(["certifying_body", "gfsi_scheme", "issue_date", "title"]);
  });

  it("rejects expiry before issue and future issue dates", () => {
    const a = buildConfirmation(ai, human({ expiry_date: "2025-01-01" }), today);
    expect(!a.ok && a.error.fieldErrors?.expiry_date).toBeTruthy();
    const b = buildConfirmation(ai, human({ issue_date: "2027-01-01" }), today);
    expect(!b.ok && b.error.fieldErrors?.issue_date).toBeTruthy();
  });

  it("works with no AI result (manual entry)", () => {
    const r = buildConfirmation(null, human(), today);
    expect(r.ok && Object.values(r.value.diff.fields).every((f) => f?.origin === "manual")).toBe(true);
  });

  it("non-English records keep the translation flag the person set", () => {
    const r = buildConfirmation(ai, human({ language: "Spanish", has_english_translation: false }), today);
    expect(r.ok && r.value.patch.has_english_translation).toBe(false);
  });

  it("coerces messy model output safely", () => {
    const { values, problems } = coerceExtractedValues({ doc_type: "passport", issue_date: "31/12/2025", audit_score: "105", gfsi_scheme: "BRCGS" });
    expect(values.doc_type).toBeNull();
    expect(values.issue_date).toBeNull();
    expect(values.audit_score).toBeNull();
    expect(values.gfsi_scheme).toBe("BRCGS");
    expect(problems).toHaveLength(3);
  });

  it("suggests expiry for fixed-cycle documents", () => {
    expect(suggestExpiry("small_supplier_assurance", "2026-01-01")).toBe("2028-01-01");
    expect(suggestExpiry("coa", "2026-01-01")).toBeNull();
  });
});

describe("OpenAI adapter", () => {
  const file = { bytes: new TextEncoder().encode("%PDF-1.4 test"), mimeType: "application/pdf", filename: "cert.pdf" };
  const response = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it("sends the PDF as input_file with a strict JSON schema and parses output_text", async () => {
    const payload = { ...ai.values, confidence: { doc_type: 0.9, issue_date: 0.9, expiry_date: 0.9, certifying_body: 0.9, facility_name: 0.5, audit_score: 0, audit_grade: 0.8, gfsi_scheme: 0.9, reference_no: 0.7, language: 1 }, warnings: [] };
    const f = response(200, { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(payload) }] }] });
    const r = await new OpenAIDocumentExtractor({ apiKey: "sk-test", fetchImpl: f as unknown as typeof fetch }).extract(file);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.values.gfsi_scheme).toBe("BRCGS");
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.input[0].content[0].type).toBe("input_file");
    expect(body.input[0].content[0].file_data).toMatch(/^data:application\/pdf;base64,/);
    expect(body.text.format.strict).toBe(true);
  });

  it("maps HTTP failures to typed errors", async () => {
    const mk = (s: number) => new OpenAIDocumentExtractor({ apiKey: "k", fetchImpl: response(s, {}) as unknown as typeof fetch }).extract(file);
    expect(await mk(401)).toMatchObject({ error: { code: "NOT_CONFIGURED" } });
    expect(await mk(429)).toMatchObject({ error: { code: "RATE_LIMITED" } });
    expect(await mk(500)).toMatchObject({ error: { code: "UPSTREAM_UNAVAILABLE" } });
  });

  it("surfaces refusals and unsupported files", async () => {
    const f = response(200, { output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] });
    expect(await new OpenAIDocumentExtractor({ apiKey: "k", fetchImpl: f as unknown as typeof fetch }).extract(file)).toMatchObject({ error: { code: "UPSTREAM_BAD_RESPONSE" } });
    expect(await new OpenAIDocumentExtractor({ apiKey: "k" }).extract({ ...file, mimeType: "application/msword" })).toMatchObject({ error: { code: "VALIDATION" } });
  });

  it("mock extractor infers from filename", async () => {
    const r = await new MockDocumentExtractor(() => today).extract({ ...file, filename: "BRCGS_cert_2026.pdf" });
    expect(r.ok && r.value.values).toMatchObject({ doc_type: "gfsi_certificate", gfsi_scheme: "BRCGS", audit_grade: "AA" });
  });
});
