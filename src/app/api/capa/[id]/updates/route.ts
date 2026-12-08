import { z } from "zod";
import { must, parse, route } from "@/lib/api";

/** Append-only CAPA log: supplier responses, notes, evidence. */
export const POST = route("edit_records", async (req, { user, db, params }) => {
  const b = parse(z.object({ update_type: z.enum(["note", "supplier_response", "evidence"]), body: z.string().trim().min(2), supplier_contact: z.string().max(200).nullable() }), await req.json().catch(() => ({})));
  must(await db.from("capa_records").select("id").eq("id", params.id).maybeSingle(), "CAPA not found");
  return must(await db.from("capa_updates").insert({ ...b, organization_id: user.organization_id, capa_id: params.id, author_id: user.id }).select("id").single());
});
