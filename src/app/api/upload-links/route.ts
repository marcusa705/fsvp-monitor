import { must, parse, route } from "@/lib/api";
import { uploadLink } from "@/lib/schemas";
import { generateToken, sha256Hex } from "@core/tokens.ts";
import { serverEnv } from "@/lib/env";

/** POST /api/upload-links — magic link for one supplier. The raw token is returned once; only its hash is stored. */
export const POST = route("create_upload_link", async (req, { user, db }) => {
  const b = parse(uploadLink, await req.json().catch(() => ({})));
  must(await db.from("suppliers").select("id").eq("id", b.supplier_id).maybeSingle(), "Supplier not found");
  const token = generateToken();
  must(await db.from("supplier_upload_tokens").insert({
    organization_id: user.organization_id, supplier_id: b.supplier_id, product_id: b.product_id, token_hash: await sha256Hex(token),
    requested_doc_types: b.requested_doc_types, message: b.message, max_uses: b.max_uses,
    expires_at: new Date(Date.now() + b.days * 864e5).toISOString(), created_by: user.id,
  }).select("id").single());
  return { url: `${serverEnv.appUrl()}/portal/${token}` };
});
