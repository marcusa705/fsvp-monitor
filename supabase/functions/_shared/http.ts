/** Shared Edge Function plumbing: typed JSON errors, cron-secret auth, admin-JWT auth. */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { HTTP_STATUS, type AppError } from "./core/result.ts";

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
export const errorResponse = (e: AppError) => json({ error: e }, HTTP_STATUS[e.code]);

export function serviceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Constant-time comparison so the cron secret cannot be guessed byte by byte. */
function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

export type Caller = { kind: "cron" } | { kind: "admin"; userId: string; organizationId: string };

/** Accepts the pg_cron call (x-cron-secret) or a signed-in Admin of an organization. */
export async function authorize(req: Request, db: SupabaseClient): Promise<Caller | AppError> {
  const secret = Deno.env.get("CRON_SECRET");
  const given = req.headers.get("x-cron-secret");
  if (given) return secret && safeEqual(given, secret) ? { kind: "cron" } : { code: "UNAUTHENTICATED", message: "Bad cron secret" };
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { code: "UNAUTHENTICATED", message: "Missing credentials" };
  const { data } = await db.auth.getUser(token);
  if (!data.user) return { code: "UNAUTHENTICATED", message: "Invalid session" };
  const { data: me } = await db.from("users").select("organization_id,role,is_active").eq("id", data.user.id).maybeSingle();
  if (!me?.is_active || me.role !== "Admin") return { code: "FORBIDDEN", message: "Only an Admin can run this" };
  return { kind: "admin", userId: data.user.id, organizationId: me.organization_id };
}

export const todayIso = () => new Date().toISOString().slice(0, 10);
