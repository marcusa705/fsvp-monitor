import { z } from "zod";
import { fail, must, parse, route } from "@/lib/api";

export const POST = route("confirm_document", async (req, { db, params }) => {
  const { reason } = parse(z.object({ reason: z.string().trim().min(3) }), await req.json().catch(() => ({})));
  const doc = must(await db.from("compliance_documents").select("id,status").eq("id", params.id).maybeSingle(), "Document not found");
  if (doc.status !== "pending_review") fail("CONFLICT", "Only documents waiting for review can be rejected");
  return must(await db.from("compliance_documents").update({ status: "rejected", rejected_reason: reason }).eq("id", doc.id).select("id").single());
});
