import { fail, must, parse, route } from "@/lib/api";
import { planDraft } from "@/lib/schemas";

/** POST /api/plans — save a DRAFT plan (new version for the supplier+product). Signing is separate. */
export const POST = route("edit_records", async (req, { user, db }) => {
  const b = parse(planDraft, await req.json().catch(() => ({})));
  const product = must(await db.from("products").select("id,supplier_id").eq("id", b.product_id).maybeSingle(), "Product not found");
  if (product.supplier_id !== b.supplier_id) fail("VALIDATION", "That product is not supplied by this supplier");
  const prev = await db.from("fsvp_plans").select("id,version,status").eq("product_id", b.product_id).order("version", { ascending: false }).limit(1);
  const last = prev.data?.[0];
  const fields = {
    intended_use_json: b.intended_use, hazard_analysis_json: b.hazard_analysis, verification_type: b.verification_type,
    verification_frequency: b.verification_frequency, verification_justification: b.verification_justification,
  };
  if (last?.status === "draft") return must(await db.from("fsvp_plans").update(fields).eq("id", last.id).select("id").single());
  return must(await db.from("fsvp_plans").insert({
    organization_id: user.organization_id, supplier_id: b.supplier_id, product_id: b.product_id, version: (last?.version ?? 0) + 1,
    supersedes_plan_id: last?.id ?? null, ...fields,
  }).select("id").single());
});
