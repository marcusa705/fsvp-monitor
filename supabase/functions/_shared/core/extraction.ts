/**
 * Document intelligence: extract metadata from supplier PDFs / images, then
 * require HUMAN CONFIRMATION before anything becomes a compliance record.
 *
 *   interface DocumentExtractor          extract(file) → ExtractionResult (proposals only)
 *   OpenAIDocumentExtractor              OpenAI Responses API, PDF via input_file, images via
 *                                        input_image, strict JSON schema output
 *   MockDocumentExtractor                deterministic, filename-driven (dev/tests)
 *   buildConfirmation(ai, human, today)  validates the person's confirmed values and records,
 *                                        field by field, whether the AI value was accepted,
 *                                        edited, or entered manually (stored for auditors)
 *
 * Nothing in this file writes to the database; the API route stores the AI output
 * on a pending_review document and the DB refuses status 'active' without a
 * confirming user (constraint documents_active_requires_confirmation).
 */
import { DOC_TYPES, GFSI_SCHEMES, type DocType, type GfsiScheme } from "./types.ts";
import { err, ok, type Result } from "./result.ts";
import { addYears, parseIsoDate } from "./dates.ts";

export const EXTRACTED_FIELDS = [
  "doc_type", "issue_date", "expiry_date", "certifying_body", "facility_name",
  "audit_score", "audit_grade", "gfsi_scheme", "reference_no", "language",
] as const;
export type ExtractedField = (typeof EXTRACTED_FIELDS)[number];

export interface ExtractedValues {
  doc_type: DocType | null;
  issue_date: string | null;
  expiry_date: string | null;
  certifying_body: string | null;
  facility_name: string | null;
  audit_score: number | null;
  audit_grade: string | null;
  gfsi_scheme: GfsiScheme | null;
  reference_no: string | null;
  language: string | null;
}

export interface ExtractionResult {
  values: ExtractedValues;
  confidence: Partial<Record<ExtractedField, number>>; // 0–1
  warnings: string[];
  provider: string;
  model: string | null;
  extracted_at: string;
}

export interface ExtractionFile {
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
}

export interface DocumentExtractor {
  readonly provider: string;
  extract(file: ExtractionFile): Promise<Result<ExtractionResult>>;
}

export const SUPPORTED_EXTRACTION_MIME = ["application/pdf", "image/jpeg", "image/png"] as const;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Default validity when a document type renews on a fixed cycle (Vettly 1 DOC_DEFAULT_YEARS). */
export const DEFAULT_VALIDITY_YEARS: Partial<Record<DocType, number>> = {
  small_supplier_assurance: 2,
  conflict_of_interest_statement: 1,
  foreign_regulator_good_standing: 1,
  fda_registration_verification: 2, // FFR renews in Oct–Dec of even-numbered years
};

// ---------------------------------------------------------------------------
// Validation of model output (no runtime deps so it runs in Deno and Node)
// ---------------------------------------------------------------------------
const isDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  try { parseIsoDate(v); return true; } catch { return false; }
};
const str = (v: unknown, max = 300): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

export function coerceExtractedValues(raw: unknown): { values: ExtractedValues; problems: string[] } {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const problems: string[] = [];
  const docType = DOC_TYPES.includes(r.doc_type as DocType) ? (r.doc_type as DocType) : null;
  if (r.doc_type && !docType) problems.push(`Unknown document type "${String(r.doc_type)}"`);
  const gfsi = GFSI_SCHEMES.includes(r.gfsi_scheme as GfsiScheme) ? (r.gfsi_scheme as GfsiScheme) : null;
  const date = (k: "issue_date" | "expiry_date") => {
    if (r[k] === null || r[k] === undefined || r[k] === "") return null;
    if (isDate(r[k])) return r[k] as string;
    problems.push(`${k} "${String(r[k])}" is not a valid YYYY-MM-DD date`);
    return null;
  };
  let score: number | null = null;
  if (typeof r.audit_score === "number" && Number.isFinite(r.audit_score)) score = r.audit_score;
  else if (typeof r.audit_score === "string" && /^\d+(\.\d+)?$/.test(r.audit_score.trim())) score = Number(r.audit_score);
  if (score !== null && (score < 0 || score > 100)) { problems.push(`audit_score ${score} outside 0–100`); score = null; }
  return {
    values: {
      doc_type: docType, issue_date: date("issue_date"), expiry_date: date("expiry_date"),
      certifying_body: str(r.certifying_body), facility_name: str(r.facility_name), audit_score: score,
      audit_grade: str(r.audit_grade, 40), gfsi_scheme: gfsi, reference_no: str(r.reference_no, 100), language: str(r.language, 40),
    },
    problems,
  };
}

// ---------------------------------------------------------------------------
// OpenAI implementation
// ---------------------------------------------------------------------------
const nullable = (t: string, extra: Record<string, unknown> = {}) => ({ type: [t, "null"], ...extra });
export const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [...EXTRACTED_FIELDS, "confidence", "warnings"],
  properties: {
    doc_type: { type: ["string", "null"], enum: [...DOC_TYPES, null] },
    issue_date: nullable("string", { description: "YYYY-MM-DD" }),
    expiry_date: nullable("string", { description: "YYYY-MM-DD; certificate/report valid-until date" }),
    certifying_body: nullable("string"),
    facility_name: nullable("string"),
    audit_score: nullable("number"),
    audit_grade: nullable("string"),
    gfsi_scheme: { type: ["string", "null"], enum: [...GFSI_SCHEMES, null] },
    reference_no: nullable("string"),
    language: nullable("string", { description: "Primary language of the document, in English, e.g. Spanish" }),
    confidence: {
      type: "object",
      additionalProperties: false,
      required: [...EXTRACTED_FIELDS],
      properties: Object.fromEntries(EXTRACTED_FIELDS.map((f) => [f, { type: "number", minimum: 0, maximum: 1 }])),
    },
    warnings: { type: "array", items: { type: "string" } },
  },
} as const;

export const EXTRACTION_PROMPT = `You read food-safety compliance documents sent by foreign food suppliers to a U.S. importer (FDA FSVP).
Extract ONLY what is printed in the document. Never guess: use null when a value is absent or illegible.
- doc_type: third_party_audit (audit report), gfsi_certificate (certificate of a GFSI scheme), coa (Certificate of Analysis),
  lab_result, haccp_harpc_plan, food_safety_plan, fda_registration_verification, letter_of_guarantee, etc.
- issue_date: date issued / audit date / report date. expiry_date: valid-until / expiry date. Format YYYY-MM-DD.
  Watch day/month order (many countries write DD/MM/YYYY).
- certifying_body: certification body or laboratory. facility_name: the audited / tested site.
- audit_score: numeric score 0–100 if printed. audit_grade: grade as printed (e.g. "AA", "Excellent", "Higher level").
- gfsi_scheme: SQF, BRCGS, FSSC_22000, IFS, GLOBALG_A_P, PrimusGFS, ISO_22000 (not GFSI-benchmarked) or Other.
- confidence: 0–1 per field; use < 0.6 when unsure. warnings: anything a reviewer must check (e.g. "certificate is a scanned copy",
  "expiry date not printed", "document appears to be for a different facility").`;

const toBase64 = (bytes: Uint8Array): string => {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
};

export interface OpenAIConfig {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class OpenAIDocumentExtractor implements DocumentExtractor {
  readonly provider = "openai";
  constructor(private readonly cfg: OpenAIConfig) {}

  async extract(file: ExtractionFile): Promise<Result<ExtractionResult>> {
    if (!SUPPORTED_EXTRACTION_MIME.includes(file.mimeType as (typeof SUPPORTED_EXTRACTION_MIME)[number])) {
      return err("VALIDATION", `AI extraction supports PDF, JPEG and PNG (got ${file.mimeType}); enter the details manually`);
    }
    if (file.bytes.byteLength > MAX_UPLOAD_BYTES) return err("VALIDATION", "File is larger than 25 MB");
    const model = this.cfg.model ?? "gpt-4.1";
    const dataUrl = `data:${file.mimeType};base64,${toBase64(file.bytes)}`;
    const filePart = file.mimeType === "application/pdf"
      ? { type: "input_file", filename: file.filename, file_data: dataUrl }
      : { type: "input_image", image_url: dataUrl, detail: "high" };
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), this.cfg.timeoutMs ?? 60_000);
    let res: Response;
    try {
      res = await (this.cfg.fetchImpl ?? fetch)(`${this.cfg.baseUrl ?? "https://api.openai.com/v1"}/responses`, {
        method: "POST",
        signal: ctl.signal,
        headers: { Authorization: `Bearer ${this.cfg.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          input: [{ role: "user", content: [filePart, { type: "input_text", text: EXTRACTION_PROMPT }] }],
          text: { format: { type: "json_schema", name: "fsvp_document_metadata", strict: true, schema: EXTRACTION_JSON_SCHEMA } },
          temperature: 0,
        }),
      });
    } catch (e) {
      const timeout = e instanceof Error && e.name === "AbortError";
      return err("UPSTREAM_UNAVAILABLE", timeout ? "AI extraction timed out" : "AI extraction service unreachable");
    } finally {
      clearTimeout(t);
    }
    if (res.status === 401) return err("NOT_CONFIGURED", "OpenAI rejected the API key");
    if (res.status === 429) return err("RATE_LIMITED", "AI extraction is rate limited; try again shortly");
    if (!res.ok) return err("UPSTREAM_UNAVAILABLE", `AI extraction failed (HTTP ${res.status})`);
    const body = (await res.json().catch(() => null)) as {
      status?: string;
      output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
    } | null;
    if (!body) return err("UPSTREAM_BAD_RESPONSE", "AI extraction returned invalid JSON");
    const parts = (body.output ?? []).flatMap((o) => (o.type === "message" ? o.content ?? [] : []));
    const refusal = parts.find((p) => p.type === "refusal");
    if (refusal) return err("UPSTREAM_BAD_RESPONSE", `AI declined to read this document: ${refusal.refusal ?? ""}`.trim());
    const text = parts.filter((p) => p.type === "output_text").map((p) => p.text ?? "").join("");
    if (body.status === "incomplete" || !text) return err("UPSTREAM_BAD_RESPONSE", "AI extraction returned no result");
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text);
    } catch {
      return err("UPSTREAM_BAD_RESPONSE", "AI extraction output was not valid JSON");
    }
    const { values, problems } = coerceExtractedValues(parsed);
    const conf = (parsed.confidence ?? {}) as Record<string, unknown>;
    const confidence: ExtractionResult["confidence"] = {};
    for (const f of EXTRACTED_FIELDS) if (typeof conf[f] === "number") confidence[f] = Math.min(1, Math.max(0, conf[f] as number));
    const warnings = [...(Array.isArray(parsed.warnings) ? (parsed.warnings as unknown[]).map(String).slice(0, 10) : []), ...problems];
    return ok({ values, confidence, warnings, provider: this.provider, model, extracted_at: new Date().toISOString() });
  }
}

// ---------------------------------------------------------------------------
// Mock implementation (no network). Infers from the filename so demos are realistic.
// ---------------------------------------------------------------------------
export class MockDocumentExtractor implements DocumentExtractor {
  readonly provider = "mock";
  constructor(private readonly today: () => string = () => new Date().toISOString().slice(0, 10)) {}

  extract(file: ExtractionFile): Promise<Result<ExtractionResult>> {
    if (!SUPPORTED_EXTRACTION_MIME.includes(file.mimeType as (typeof SUPPORTED_EXTRACTION_MIME)[number])) {
      return Promise.resolve(err("VALIDATION", `AI extraction supports PDF, JPEG and PNG (got ${file.mimeType}); enter the details manually`));
    }
    const n = file.filename.toLowerCase();
    const today = this.today();
    const issue = addYears(today, -1);
    let v: ExtractedValues = {
      doc_type: "other", issue_date: null, expiry_date: null, certifying_body: null, facility_name: null,
      audit_score: null, audit_grade: null, gfsi_scheme: null, reference_no: null, language: "English",
    };
    if (/brc|sqf|fssc|ifs|globalg|primus|cert/.test(n)) {
      const scheme: GfsiScheme = /brc/.test(n) ? "BRCGS" : /sqf/.test(n) ? "SQF" : /fssc/.test(n) ? "FSSC_22000" : /ifs/.test(n) ? "IFS" : /globalg/.test(n) ? "GLOBALG_A_P" : /primus/.test(n) ? "PrimusGFS" : "Other";
      v = { ...v, doc_type: "gfsi_certificate", gfsi_scheme: scheme, issue_date: issue, expiry_date: addYears(issue, 1),
        certifying_body: "SGS (mock)", audit_grade: scheme === "BRCGS" ? "AA" : scheme === "SQF" ? "Excellent" : null, audit_score: scheme === "SQF" ? 97 : null };
    } else if (/audit/.test(n)) {
      v = { ...v, doc_type: "third_party_audit", issue_date: issue, expiry_date: addYears(issue, 1), certifying_body: "Bureau Veritas (mock)", audit_score: 92 };
    } else if (/coa|analysis|lab/.test(n)) {
      v = { ...v, doc_type: /lab/.test(n) ? "lab_result" : "coa", issue_date: today, certifying_body: "Eurofins (mock)", reference_no: "LOT-MOCK-001" };
    } else if (/haccp|harpc/.test(n)) {
      v = { ...v, doc_type: "haccp_harpc_plan", issue_date: issue };
    } else if (/registration|ffr/.test(n)) {
      v = { ...v, doc_type: "fda_registration_verification", issue_date: issue, expiry_date: addYears(issue, 2) };
    }
    if (/_es\b|spanish|espanol/.test(n)) v.language = "Spanish";
    const confidence = Object.fromEntries(EXTRACTED_FIELDS.map((f) => [f, v[f] === null ? 0 : 0.72]));
    return Promise.resolve(ok({
      values: v, confidence, warnings: ["Mock extractor: values inferred from the file name. Set OPENAI_API_KEY for real extraction."],
      provider: this.provider, model: null, extracted_at: new Date().toISOString(),
    }));
  }
}

export function createDocumentExtractor(env: { OPENAI_API_KEY?: string; OPENAI_MODEL?: string; EXTRACTION_MODE?: string }): DocumentExtractor {
  if (env.EXTRACTION_MODE !== "mock" && env.OPENAI_API_KEY) {
    return new OpenAIDocumentExtractor({ apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL });
  }
  return new MockDocumentExtractor();
}

// ---------------------------------------------------------------------------
// Human confirmation
// ---------------------------------------------------------------------------
export interface ConfirmInput extends ExtractedValues {
  title: string;
  product_id: string | null;
  has_english_translation: boolean;
}

export type FieldOrigin = "accepted" | "edited" | "manual";

export interface Confirmation {
  patch: ConfirmInput & { status: "active"; confirmation_diff_json: ConfirmationDiff };
  diff: ConfirmationDiff;
}

export interface ConfirmationDiff {
  fields: Partial<Record<ExtractedField, { ai: unknown; confirmed: unknown; origin: FieldOrigin; ai_confidence: number | null }>>;
  low_confidence_accepted: ExtractedField[];
  ai_provider: string | null;
  ai_warnings: string[];
}

const AUDIT_TYPES: DocType[] = ["third_party_audit", "gfsi_certificate"];

export function buildConfirmation(ai: ExtractionResult | null, human: ConfirmInput, today: string): Result<Confirmation> {
  const fe: Record<string, string> = {};
  if (!human.title?.trim()) fe.title = "Give the document a title";
  if (!human.doc_type || !DOC_TYPES.includes(human.doc_type)) fe.doc_type = "Choose the document type";
  if (!human.issue_date) fe.issue_date = "Issue date is required";
  else if (!isDate(human.issue_date)) fe.issue_date = "Use a valid date";
  else if (human.issue_date > today) fe.issue_date = "Issue date cannot be in the future";
  if (human.expiry_date && !isDate(human.expiry_date)) fe.expiry_date = "Use a valid date";
  if (human.issue_date && human.expiry_date && isDate(human.issue_date) && isDate(human.expiry_date) && human.expiry_date < human.issue_date) {
    fe.expiry_date = "Expiry date must be on or after the issue date";
  }
  if (human.doc_type && AUDIT_TYPES.includes(human.doc_type)) {
    if (!human.certifying_body?.trim()) fe.certifying_body = "Certifying body is required for audits and certificates";
    if (!human.expiry_date) fe.expiry_date = "Audits and certificates need an expiry / valid-until date";
  }
  if (human.doc_type === "gfsi_certificate" && !human.gfsi_scheme) fe.gfsi_scheme = "Choose the certification scheme";
  if (human.gfsi_scheme && !GFSI_SCHEMES.includes(human.gfsi_scheme)) fe.gfsi_scheme = "Unknown scheme";
  if (human.audit_score !== null && (typeof human.audit_score !== "number" || human.audit_score < 0 || human.audit_score > 100)) {
    fe.audit_score = "Score must be between 0 and 100";
  }
  const lang = (human.language ?? "English").trim() || "English";
  if (!/^english$/i.test(lang) && human.has_english_translation === undefined) {
    fe.has_english_translation = "Say whether an English translation is available (21 CFR 1.510(b))";
  }
  if (Object.keys(fe).length) return err("VALIDATION", "Please fix the highlighted fields", { fieldErrors: fe });

  const fields: ConfirmationDiff["fields"] = {};
  const lowConf: ExtractedField[] = [];
  for (const f of EXTRACTED_FIELDS) {
    const aiVal = ai?.values[f] ?? null;
    const confirmed = f === "language" ? lang : human[f] ?? null;
    const conf = ai?.confidence[f] ?? null;
    let origin: FieldOrigin;
    if (aiVal === null || aiVal === undefined) origin = "manual";
    else origin = String(aiVal) === String(confirmed) ? "accepted" : "edited";
    if (confirmed === null && aiVal === null) continue;
    fields[f] = { ai: aiVal, confirmed, origin, ai_confidence: conf };
    if (origin === "accepted" && conf !== null && conf < 0.6) lowConf.push(f);
  }
  const diff: ConfirmationDiff = { fields, low_confidence_accepted: lowConf, ai_provider: ai?.provider ?? null, ai_warnings: ai?.warnings ?? [] };
  return ok({
    diff,
    patch: {
      ...human,
      title: human.title.trim(),
      language: lang,
      has_english_translation: /^english$/i.test(lang) ? true : !!human.has_english_translation,
      status: "active",
      confirmation_diff_json: diff,
    },
  });
}

/** Suggest an expiry when a fixed-cycle document has none printed. */
export function suggestExpiry(docType: DocType, issueDate: string | null): string | null {
  const years = DEFAULT_VALIDITY_YEARS[docType];
  return years && issueDate ? addYears(issueDate, years) : null;
}
