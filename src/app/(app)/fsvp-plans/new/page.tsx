import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { can, whyNot } from "@core/permissions.ts";
import { ErrorNote, PageHeader } from "@/components/common";
import { PlanWizard } from "@/components/plan-wizard";

export const metadata = { title: "New FSVP plan" };

export default async function NewPlan({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  const user = await requireUser();
  if (!can(user, "edit_records")) return <ErrorNote message={whyNot(user, "edit_records") ?? "Not allowed"} />;
  const db = await createUserClient();
  const [s, p] = await Promise.all([
    db.from("suppliers").select("id,name").is("archived_at", null).is("hidden_at", null).neq("approval_status", "not_required").order("name"),
    db.from("products").select("id,name,supplier_id,hazard_category,is_rte,intended_use").neq("link_status", "archived").order("name"),
  ]);
  if (s.error || p.error) return <ErrorNote message={(s.error ?? p.error)!.message} />;
  return (
    <>
      <PageHeader title="FSVP Wizard" description="Build an audit-ready Foreign Supplier Verification Program for one food from one supplier." />
      <PlanWizard suppliers={s.data} products={p.data} defaultSupplierId={(await searchParams).supplier} canSign={can(user, "sign_plan")} signBlockedReason={whyNot(user, "sign_plan")} />
    </>
  );
}
