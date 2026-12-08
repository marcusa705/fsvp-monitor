import { fail, must, route } from "@/lib/api";
import { extractor } from "@/lib/services";
import { sha256Hex } from "@core/tokens.ts";
import { MAX_UPLOAD_BYTES, SUPPORTED_EXTRACTION_MIME } from "@core/extraction.ts";

export const ACCEPTED_MIME = [...SUPPORTED_EXTRACTION_MIME, "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"];
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "application/msword": "doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx" };

/**
 * POST /api/documents/upload (multipart: file, supplier_id)
 * Stores the file privately, runs AI extraction, and creates a PENDING_REVIEW document
 * holding the AI proposal. Nothing becomes a compliance record until /confirm.
 * If extraction fails, the upload still succeeds and the error is shown for manual entry.
 */
export const POST = route("edit_records", async (req, { user, db }) => {
  const form = await req.formData().catch(() => fail("VALIDATION", "Send the file as multipart/form-data"));
  const file = form.get("file");
  const supplierId = String(form.get("supplier_id") ?? "");
  if (!(file instanceof File) || file.size === 0) fail("VALIDATION", "Choose a file", { fieldErrors: { file: "Choose a file" } });
  const f = file as File;
  if (f.size > MAX_UPLOAD_BYTES) fail("VALIDATION", "File is larger than 25 MB");
  if (!ACCEPTED_MIME.includes(f.type)) fail("VALIDATION", "Upload a PDF, JPG/PNG, Word or Excel file");
  must(await db.from("suppliers").select("id").eq("id", supplierId).maybeSingle(), "Supplier not found");

  const bytes = new Uint8Array(await f.arrayBuffer());
  const path = `${user.organization_id}/${supplierId}/${crypto.randomUUID()}.${EXT[f.type]}`;
  const up = await db.storage.from("compliance-docs").upload(path, bytes, { contentType: f.type, upsert: false });
  if (up.error) fail("UPSTREAM_UNAVAILABLE", `Could not store the file: ${up.error.message}`);

  const ai = SUPPORTED_EXTRACTION_MIME.includes(f.type as (typeof SUPPORTED_EXTRACTION_MIME)[number])
    ? await extractor().extract({ bytes, mimeType: f.type, filename: f.name })
    : null;
  const title = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 150);
  const doc = must(await db.from("compliance_documents").insert({
    organization_id: user.organization_id, supplier_id: supplierId, doc_type: ai?.ok ? ai.value.values.doc_type ?? "other" : "other", title,
    file_url: path, file_sha256: await sha256Hex(bytes), file_size_bytes: f.size, mime_type: f.type, status: "pending_review", source: "user_upload",
    ai_extracted_metadata_json: ai?.ok ? ai.value : null, extraction_provider: ai?.ok ? ai.value.provider : null,
    extraction_error: ai && !ai.ok ? ai.error.message : ai ? null : "AI extraction supports PDF and images only",
    uploaded_by_label: user.email,
  }).select("id,title,supplier_id,ai_extracted_metadata_json,extraction_error").single());
  return { id: doc.id, title: doc.title, supplier_id: doc.supplier_id, ai: doc.ai_extracted_metadata_json, extraction_error: doc.extraction_error };
});
