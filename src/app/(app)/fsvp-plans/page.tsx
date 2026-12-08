import Link from "next/link";
import { Plus } from "lucide-react";
import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { can } from "@core/permissions.ts";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Empty, ErrorNote, PageHeader } from "@/components/common";
import { fmtDate, label } from "@/lib/format";

export const metadata = { title: "FSVP plans" };

export default async function PlansPage() {
  const user = await requireUser();
  const db = await createUserClient();
  const r = await db.from("fsvp_plans").select("id,version,status,qi_signed_at,next_review_date,verification_type,verification_frequency,suppliers(id,name),products(name),users:qi_signed_by(full_name)").order("updated_at", { ascending: false });
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <PageHeader title="FSVP Plans" description="One plan per food and foreign supplier. Signed plans are immutable; revisions create a new version."
        actions={can(user, "edit_records") ? <Button asChild><Link href="/fsvp-plans/new"><Plus /> New plan</Link></Button> : null} />
      {r.error ? <ErrorNote message={r.error.message} /> : !r.data.length ? <Empty title="No plans yet" /> : (
        <div className="rounded-lg border border-slate-200 bg-white"><Table>
          <THead><TR><TH>Supplier</TH><TH>Food</TH><TH>Version</TH><TH>Status</TH><TH>Verification</TH><TH>Signed by</TH><TH>Review due</TH></TR></THead>
          <TBody>{r.data.map((p) => {
            const s = p.suppliers as unknown as { id: string; name: string };
            return (
              <TR key={p.id}>
                <TD><Link className="font-medium hover:underline" href={`/fsvp-plans/${p.id}`}>{s?.name}</Link></TD>
                <TD>{(p.products as unknown as { name: string })?.name}</TD><TD>v{p.version}</TD>
                <TD><Badge tone={p.status === "signed" ? "green" : p.status === "draft" ? "amber" : "neutral"}>{label(p.status)}</Badge></TD>
                <TD>{label(p.verification_type)} · {label(p.verification_frequency)}</TD>
                <TD>{(p.users as unknown as { full_name: string } | null)?.full_name ?? "—"}{p.qi_signed_at ? <div className="text-xs text-muted-foreground">{fmtDate(p.qi_signed_at)}</div> : null}</TD>
                <TD className={p.status === "signed" && p.next_review_date && p.next_review_date < today ? "font-medium text-red-700" : ""}>{fmtDate(p.next_review_date)}</TD>
              </TR>);
          })}</TBody>
        </Table></div>
      )}
    </>
  );
}
