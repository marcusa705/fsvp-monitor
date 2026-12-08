import { NextResponse } from "next/server";
import { fail, must, route } from "@/lib/api";

/** GET /api/documents/:id/file — redirect to a 5-minute signed URL (RLS-checked on both the row and the storage object). */
export const GET = route("read", async (_req, { db, params }) => {
  const doc = must(await db.from("compliance_documents").select("file_url").eq("id", params.id).maybeSingle(), "Document not found");
  const s = await db.storage.from("compliance-docs").createSignedUrl(doc.file_url, 300);
  if (s.error || !s.data) fail("NOT_FOUND", "The file is not available in storage (seeded demo documents have no file)");
  return NextResponse.redirect(s.data!.signedUrl);
});
