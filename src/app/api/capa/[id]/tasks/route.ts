import { z } from "zod";
import { must, parse, route } from "@/lib/api";

export const POST = route("edit_records", async (req, { user, db, params }) => {
  const b = parse(z.object({ title: z.string().trim().min(2), assignee_id: z.string().uuid().nullable(), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }), await req.json().catch(() => ({})));
  must(await db.from("capa_records").select("id").eq("id", params.id).maybeSingle(), "CAPA not found");
  return must(await db.from("capa_tasks").insert({ ...b, organization_id: user.organization_id, capa_id: params.id }).select("id").single());
});

export const PATCH = route("edit_records", async (req, { db, params }) => {
  const b = parse(z.object({ task_id: z.string().uuid(), is_done: z.boolean() }), await req.json().catch(() => ({})));
  return must(await db.from("capa_tasks").update({ is_done: b.is_done, done_at: b.is_done ? new Date().toISOString() : null }).eq("id", b.task_id).eq("capa_id", params.id).select("id").maybeSingle(), "Task not found");
});
