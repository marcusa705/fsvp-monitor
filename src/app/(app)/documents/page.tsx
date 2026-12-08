import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { can } from "@core/permissions.ts";
import { ErrorNote, PageHeader } from "@/components/common";
import { UploadDrawer } from "@/components/upload-drawer";
import { DocumentVault } from "@/components/document-vault";

export const metadata = { title: "Document Vault" };

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ expiring?: string }> }) {
  const user = await requireUser();
  const db = await createUserClient();
  const [d, s, p] = await Promise.all([
    db.from("v_documents").select("id,title,doc_type,supplier_id,supplier_name,product_name,issue_date,expiry_date,certifying_body,gfsi_scheme,audit_grade,language,has_english_translation,status,expiry_state,days_to_expiry,source,ai_extracted_metadata_json,extraction_error,voided_at").is("voided_at", null).order("expiry_date", { ascending: true, nullsFirst: false }),
    db.from("suppliers").select("id,name").is("hidden_at", null).order("name"),
    db.from("products").select("id,name,supplier_id").order("name"),
  ]);
  const err = d.error ?? s.error ?? p.error;
  return (
    <>
      <PageHeader title="Document Vault" description="Every supplier certificate, audit, COA, HACCP plan and registration record. Expiring records are escalated automatically at 60, 30 and 7 days."
        actions={can(user, "edit_records") && !err ? <UploadDrawer suppliers={s.data!} products={p.data!} /> : null} />
      {err ? <ErrorNote message={err.message} /> : <DocumentVault rows={d.data!} suppliers={s.data!} products={p.data!} canEdit={can(user, "edit_records")} initialExpiring={(await searchParams).expiring === "30"} />}
    </>
  );
}
