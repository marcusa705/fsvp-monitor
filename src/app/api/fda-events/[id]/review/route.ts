import { z } from "zod";
import { must, parse, route } from "@/lib/api";
import { recomputeRisk } from "@/lib/services";

/** Confirm or reject an FDA record matched by firm name. */
export const POST = route("edit_records", async (req, { user, db, params }) => {
  const { decision } = parse(z.object({ decision: z.enum(["confirm", "reject"]) }), await req.json().catch(() => ({})));
  const now = new Date().toISOString();
  const ev = must(await db.from("fda_events").update(decision === "confirm"
    ? { needs_match_review: false, reviewed_by: user.email, reviewed_at: now }
    : { match_rejected: true, reviewed_by: user.email, reviewed_at: now }).eq("id", params.id).select("id,supplier_id").maybeSingle(), "FDA record not found");
  const alerts = db.from("regulatory_alerts").update(decision === "confirm" ? { match_basis: "fei" } : { status: "resolved", resolution_note: `Not our supplier (match rejected by ${user.email})` }).eq("event_id", ev.id);
  if (decision === "reject") await alerts.neq("status", "resolved"); else await alerts;
  await recomputeRisk(user.organization_id, ev.supplier_id);
  return { ok: true };
});
