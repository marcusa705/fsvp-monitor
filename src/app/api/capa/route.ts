import { must, parse, route } from "@/lib/api";
import { capaCreate } from "@/lib/schemas";

/** POST /api/capa — open a CAPA (from an alert, a failed verification, or manually). */
export const POST = route("edit_records", async (req, { user, db }) => {
  const b = parse(capaCreate, await req.json().catch(() => ({})));
  const row = must(await db.from("capa_records").insert({ ...b, organization_id: user.organization_id, owner_id: user.id }).select("id").single());
  await db.from("capa_updates").insert({ organization_id: user.organization_id, capa_id: row.id, update_type: "status_change", body: "CAPA opened", author_id: user.id });
  if (b.alert_id) await db.from("regulatory_alerts").update({ status: "acknowledged" }).eq("id", b.alert_id).eq("status", "open");
  return row;
});
