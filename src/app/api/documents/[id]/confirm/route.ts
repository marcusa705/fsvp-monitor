import { fail, must, parse, route } from "@/lib/api";
import { confirmDocument } from "@/lib/schemas";
import { buildConfirmation, type ExtractionResult } from "@core/extraction.ts";
import { recomputeRisk, today } from "@/lib/services";

/**
 * POST /api/documents/:id/confirm — the human-confirmation step.
 * Validates the person's values, records field-by-field whether each AI value was
 * accepted, edited or entered manually, and activates the record. The database
 * stamps confirmed_by/confirmed_at itself and refuses 'active' without them.
 */
export const POST = route("confirm_document", async (req, { user, db, params }) => {
  const input = parse(confirmDocument, await req.json().catch(() => ({})));
  const doc = must(await db.from("compliance_documents").select("id,supplier_id,status,ai_extracted_metadata_json").eq("id", params.id).maybeSingle(), "Document not found");
  if (doc.status !== "pending_review") fail("CONFLICT", "This document has already been reviewed");
  const ai = doc.ai_extracted_metadata_json as ExtractionResult | null;
  const c = buildConfirmation(ai && "values" in ai ? ai : null, input, today());
  if (!c.ok) fail(c.error.code, c.error.message, { fieldErrors: c.error.fieldErrors });
  if (!c.ok) return null;
  const p = c.value.patch;
  const row = must(await db.from("compliance_documents").update({
    title: p.title, product_id: p.product_id, doc_type: p.doc_type, issue_date: p.issue_date, expiry_date: p.expiry_date,
    certifying_body: p.certifying_body, facility_name: p.facility_name, audit_score: p.audit_score, audit_grade: p.audit_grade,
    gfsi_scheme: p.gfsi_scheme, reference_no: p.reference_no, language: p.language, has_english_translation: p.has_english_translation,
    status: "active", confirmation_diff_json: p.confirmation_diff_json,
    retain_until: new Date(Date.now() + 2 * 365 * 864e5).toISOString().slice(0, 10),
  }).eq("id", doc.id).select("id,confirmed_by,confirmed_at").single());
  await recomputeRisk(user.organization_id, doc.supplier_id);
  return { ...row, low_confidence_accepted: c.value.diff.low_confidence_accepted };
});
