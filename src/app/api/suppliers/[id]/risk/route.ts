import { fail, must, route } from "@/lib/api";
import { recomputeRisk } from "@/lib/services";

/** POST /api/suppliers/:id/risk — recompute and return the explainable breakdown. */
export const POST = route("read", async (_req, { user, db, params }) => {
  must(await db.from("suppliers").select("id").eq("id", params.id).maybeSingle(), "Supplier not found"); // RLS proves tenancy
  const r = await recomputeRisk(user.organization_id, params.id);
  if (!r.ok) fail(r.error.code, r.error.message);
  return r.ok ? r.value : null;
});
