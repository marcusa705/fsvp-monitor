import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { ErrorNote, PageHeader } from "@/components/common";
import { SupplierRoster } from "@/components/supplier-roster";
import { AddSupplierDialog } from "@/components/add-supplier";
import { can } from "@core/permissions.ts";

export const metadata = { title: "Suppliers" };

export default async function SuppliersPage() {
  const user = await requireUser();
  const db = await createUserClient();
  const r = await db.from("v_supplier_roster")
    .select("id,name,country,fei_number,duns_number,fda_reg_status,risk_score,risk_tier,status,approval_status,next_due_date,product_categories,product_count,open_alerts,critical_alerts,active_holds,archived_at,hidden_at,risk_breakdown_json,contact_name,contact_email,last_checked_at")
    .is("hidden_at", null).order("name");
  return (
    <>
      <PageHeader title="Supplier Directory" description="Every foreign supplier you import from, with FDA risk, FSVP compliance status and next verification due."
        actions={can(user, "edit_records") ? <AddSupplierDialog /> : null} />
      {r.error ? <ErrorNote message={`Could not load suppliers: ${r.error.message}`} /> : <SupplierRoster rows={r.data ?? []} />}
    </>
  );
}
