import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/admin";
import { isWellFormedToken, sha256Hex } from "@core/tokens.ts";
import { HTTP_STATUS, type AppError } from "@core/result.ts";
import { DOC_TYPES } from "@core/types.ts";
import { MAX_UPLOAD_BYTES } from "@core/extraction.ts";
import { extractor } from "@/lib/services";
import { ACCEPTED_MIME } from "@/app/api/documents/upload/route";

const out = (e: AppError) => NextResponse.json({ error: e }, { status: HTTP_STATUS[e.code] });

/**
 * PUBLIC: supplier upload through a magic link. The token is the only credential:
 * redeem_upload_token() atomically checks expiry/revocation/use limit and returns the
 * organization + supplier it is scoped to. The file lands as pending_review with the AI
 * proposal attached — it never counts toward compliance until the importer confirms it.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isWellFormedToken(token)) return out({ code: "NOT_FOUND", message: "This link isn't valid." });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) return out({ code: "VALIDATION", message: "Please choose a file." });
  if (file.size > MAX_UPLOAD_BYTES) return out({ code: "VALIDATION", message: "The file is larger than 25 MB." });
  if (!ACCEPTED_MIME.includes(file.type)) return out({ code: "VALIDATION", message: "Please upload a PDF, image (JPG/PNG), Word or Excel file." });
  const docType = String(form!.get("doc_type") ?? "other");
  const lang = String(form!.get("language") ?? "English").slice(0, 40);
  const exp = String(form!.get("expires_on") ?? "");

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return out({ code: "NOT_CONFIGURED", message: "Supplier uploads are not enabled on this test site yet." });
  const db = createServiceClient();
  const red = await db.rpc("redeem_upload_token", { p_token_hash: await sha256Hex(token) });
  if (red.error || !red.data) return out({ code: "FORBIDDEN", message: "This link has expired, was cancelled or has reached its upload limit." });
  const t = red.data as { id: string; organization_id: string; supplier_id: string; product_id: string | null; requested_doc_types: string[] };
  if (!t.requested_doc_types.includes(docType) || !DOC_TYPES.includes(docType as (typeof DOC_TYPES)[number])) return out({ code: "VALIDATION", message: "That document type was not requested." });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  const path = `${t.organization_id}/${t.supplier_id}/portal-${crypto.randomUUID()}.${ext}`;
  const up = await db.storage.from("compliance-docs").upload(path, bytes, { contentType: file.type, upsert: false });
  if (up.error) return out({ code: "UPSTREAM_UNAVAILABLE", message: "Upload failed. Please try again." });
  const ai = file.type === "application/pdf" || file.type.startsWith("image/") ? await extractor().extract({ bytes, mimeType: file.type, filename: file.name }) : null;
  const ins = await db.from("compliance_documents").insert({
    organization_id: t.organization_id, supplier_id: t.supplier_id, product_id: t.product_id, doc_type: docType,
    title: `${file.name.replace(/\.[^.]+$/, "").slice(0, 120)} (from supplier)`, file_url: path, file_sha256: await sha256Hex(bytes),
    file_size_bytes: file.size, mime_type: file.type, language: lang, has_english_translation: /^english$/i.test(lang),
    expiry_date: /^\d{4}-\d{2}-\d{2}$/.test(exp) ? exp : null, status: "pending_review", source: "supplier_portal", upload_token_id: t.id,
    uploaded_by_label: "Supplier (via upload link)", ai_extracted_metadata_json: ai?.ok ? ai.value : null,
    extraction_provider: ai?.ok ? ai.value.provider : null, extraction_error: ai && !ai.ok ? ai.error.message : null,
  });
  if (ins.error) return out({ code: "INTERNAL", message: "Upload failed. Please try again." });
  await db.from("notifications").insert({ organization_id: t.organization_id, title: "Supplier uploaded a document", body: `${file.name} is waiting for review`, severity: "low" });
  return NextResponse.json({ data: { ok: true } });
}
