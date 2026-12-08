import { must, parse, route } from "@/lib/api";
import { supplierCreate } from "@/lib/schemas";
import { recomputeRisk } from "@/lib/services";

/** POST /api/suppliers — add a foreign supplier (Admin/QI). */
export const POST = route("edit_records", async (req, { user, db }) => {
  const body = parse(supplierCreate, await req.json().catch(() => ({})));
  const row = must(await db.from("suppliers").insert({ ...body, organization_id: user.organization_id }).select("id").single());
  await recomputeRisk(user.organization_id, row.id);
  return row;
});
