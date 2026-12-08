import { z } from "zod";
import { fail, must, parse, route } from "@/lib/api";

const credentials = z.object({
  basis: z.string().max(500).nullable(), education: z.string().max(500).nullable(), training_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  experience: z.string().max(2000).nullable(), languages: z.array(z.string().max(40)).max(20), credential_expires: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
}).passthrough();
const body = z.object({ role: z.enum(["Admin", "Qualified_Individual", "Viewer"]).optional(), qi_designated: z.boolean().optional(), is_active: z.boolean().optional(), qi_credentials: credentials.optional() });

/** PATCH /api/users/:id — self: own QI credentials; Admin: roles, QI designation, access. (DB guard enforces the same.) */
export const PATCH = route("read", async (req, { user, db, params }) => {
  const b = parse(body, await req.json().catch(() => ({})));
  const self = params.id === user.id;
  if (!self && user.role !== "Admin") fail("FORBIDDEN", "Only an Admin can edit other users");
  if ((b.role || b.is_active !== undefined) && self) fail("FORBIDDEN", "You cannot change your own role or access");
  return must(await db.from("users").update(b).eq("id", params.id).select("id").maybeSingle(), "User not found");
});
