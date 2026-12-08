import { fail, must, parse, route } from "@/lib/api";
import { capaPatch } from "@/lib/schemas";
import { can, whyNot } from "@core/permissions.ts";

/** PATCH /api/capa/:id — update investigation / status. Closing requires a signing QI (also enforced in the DB). */
export const PATCH = route("edit_records", async (req, { user, db, params }) => {
  const b = parse(capaPatch, await req.json().catch(() => ({})));
  const before = must(await db.from("capa_records").select("id,status").eq("id", params.id).maybeSingle(), "CAPA not found");
  if (before.status === "closed") fail("CONFLICT", "A closed CAPA is a permanent record");
  if (b.status === "closed") {
    if (!can(user, "close_capa")) fail("FORBIDDEN", whyNot(user, "close_capa") ?? "Not allowed");
    const missing = (["root_cause", "corrective_action", "closure_verification"] as const).filter((k) => !b[k]);
    const fe: Record<string, string> = Object.fromEntries(missing.map((k) => [k, "Required to close"]));
    if (!b.effectiveness_verified) fe.effectiveness_verified = "Verify effectiveness before closing";
    if (Object.keys(fe).length) fail("VALIDATION", "Complete the investigation before closing", { fieldErrors: fe });
  }
  const row = must(await db.from("capa_records").update(b).eq("id", params.id).select("id,status").single());
  if (b.status && b.status !== before.status) await db.from("capa_updates").insert({ organization_id: user.organization_id, capa_id: row.id, update_type: "status_change", body: `Status: ${before.status} → ${b.status}`, author_id: user.id });
  return row;
});
