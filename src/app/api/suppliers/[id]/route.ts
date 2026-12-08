import { must, parse, route } from "@/lib/api";
import { supplierPatch } from "@/lib/schemas";
import { recomputeRisk } from "@/lib/services";

/** PATCH /api/suppliers/:id — edit details, approval status, archive. */
export const PATCH = route("edit_records", async (req, { user, db, params }) => {
  const { archived, ...body } = parse(supplierPatch, await req.json().catch(() => ({})));
  const patch: Record<string, unknown> = { ...body };
  if (archived !== undefined) Object.assign(patch, archived ? { archived_at: new Date().toISOString(), archived_by: user.email } : { archived_at: null, archived_by: null });
  const row = must(await db.from("suppliers").update(patch).eq("id", params.id).select("id").maybeSingle(), "Supplier not found");
  await recomputeRisk(user.organization_id, row.id);
  return row;
});
