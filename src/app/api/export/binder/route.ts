import { NextResponse } from "next/server";
import { fail, must, route } from "@/lib/api";
import { buildInspectionBinder } from "@core/binder.ts";
import { err, ok } from "@core/result.ts";
import { loadBinderData } from "@/lib/binder-data";
import { createServiceClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

/**
 * GET /api/export/binder?format=zip|pdf&supplierId=
 * One-click FDA Inspection Export: indexed ZIP (originals + generated PDFs + SHA-256 manifest) or one merged PDF.
 * Data is read through the user's RLS client; original files are downloaded with the user's storage policy.
 */
export const GET = route("export_binder", async (req, { user, db }) => {
  const url = new URL(req.url);
  const format = url.searchParams.get("format") === "pdf" ? "pdf" : "zip";
  const supplierId = url.searchParams.get("supplierId");
  if (supplierId) must(await db.from("suppliers").select("id").eq("id", supplierId).maybeSingle(), "Supplier not found");
  const data = await loadBinderData(db, user, supplierId);
  const out = await buildInspectionBinder(data, async (path) => {
    const r = await db.storage.from("compliance-docs").download(path);
    return r.error || !r.data ? err("NOT_FOUND", "file missing from storage") : ok(new Uint8Array(await r.data.arrayBuffer()));
  }, format);
  if (!out.ok) fail(out.error.code, out.error.message);
  if (!out.ok) return null;
  // Exports are themselves evidence: record who exported what (service role; audit trail is not client-writable).
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) await createServiceClient().from("notifications").insert({ organization_id: user.organization_id, user_id: user.id, title: "Inspection binder exported", body: `${out.value.filename} · ${out.value.manifest.length} files${out.value.warnings.length ? ` · ${out.value.warnings.length} gap(s)` : ""}`, severity: "low" });
  return new NextResponse(Buffer.from(out.value.bytes), {
    headers: {
      "Content-Type": out.value.contentType,
      "Content-Disposition": `attachment; filename="${out.value.filename}"`,
      "Cache-Control": "no-store",
      "X-Binder-Warnings": String(out.value.warnings.length),
    },
  });
});
