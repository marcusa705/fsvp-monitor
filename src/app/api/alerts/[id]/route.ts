import { z } from "zod";
import { must, parse, route } from "@/lib/api";
import { recomputeRisk } from "@/lib/services";

const body = z.discriminatedUnion("status", [
  z.object({ status: z.literal("acknowledged") }),
  z.object({ status: z.literal("open") }),
  z.object({ status: z.literal("resolved"), resolution_note: z.string().trim().min(5, "Explain how it was resolved") }),
]);

/** PATCH /api/alerts/:id — acknowledge / resolve (who & when are stamped by the database). */
export const PATCH = route("edit_records", async (req, { user, db, params }) => {
  const b = parse(body, await req.json().catch(() => ({})));
  const row = must(await db.from("regulatory_alerts").update(b).eq("id", params.id).select("id,supplier_id,status").maybeSingle(), "Alert not found");
  await recomputeRisk(user.organization_id, row.supplier_id);
  return row;
});
