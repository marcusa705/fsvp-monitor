import "server-only";
import { createServiceClient } from "@/lib/supabase/admin";
import { isWellFormedToken, sha256Hex } from "@core/tokens.ts";
import { err, ok, type Result } from "@core/result.ts";

const INVALID = "This link isn't valid. Please ask the person who sent it for a new one.";

/** Read-only view of a magic link (does NOT consume a use). Service role, scoped by token hash. */
export async function loadPortal(token: string): Promise<Result<{ company: string; supplier: string; doc_types: string[]; message: string | null; expires_at: string; uploads_left: number }>> {
  if (!isWellFormedToken(token)) return err("NOT_FOUND", INVALID);
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return err("NOT_CONFIGURED", "Supplier uploads are not enabled on this test site yet (server key missing).");
  const db = createServiceClient();
  const r = await db.from("supplier_upload_tokens").select("organization_id,supplier_id,requested_doc_types,message,expires_at,max_uses,use_count,revoked_at,organizations(name),suppliers(name)").eq("token_hash", await sha256Hex(token)).maybeSingle();
  if (r.error) return err("INTERNAL", "Something went wrong. Please try again later.");
  const t = r.data;
  if (!t) return err("NOT_FOUND", INVALID);
  if (t.revoked_at) return err("FORBIDDEN", "This request was cancelled. Please contact the person who sent you this link.");
  if (new Date(t.expires_at) < new Date()) return err("FORBIDDEN", "This link has expired. Please ask the person who sent it for a new one.");
  if (t.use_count >= t.max_uses) return err("FORBIDDEN", "The upload limit for this link has been reached.");
  return ok({
    company: (t.organizations as unknown as { name: string }).name, supplier: (t.suppliers as unknown as { name: string }).name,
    doc_types: t.requested_doc_types, message: t.message, expires_at: t.expires_at, uploads_left: t.max_uses - t.use_count,
  });
}
