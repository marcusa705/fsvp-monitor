import { z } from "zod";
import { must, parse, route } from "@/lib/api";

const body = z.object({ listing_id: z.string().uuid(), note: z.string().max(500).optional() });

export const POST = route("edit_records", async (req, { user, db }) => {
  const b = parse(body, await req.json().catch(() => ({})));
  return must(await db.from("discovery_shortlist").upsert({ organization_id: user.organization_id, listing_id: b.listing_id, note: b.note ?? null, added_by: user.id }, { onConflict: "organization_id,listing_id" }).select("id").single());
});

/** Removing from a shortlist is an Admin-only delete under RLS; QIs get a clear error. */
export const DELETE = route("edit_records", async (req, { db }) => {
  const b = parse(body, await req.json().catch(() => ({})));
  const r = must(await db.from("discovery_shortlist").delete().eq("listing_id", b.listing_id).select("id"));
  return { removed: r.length };
});
