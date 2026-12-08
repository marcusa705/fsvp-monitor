import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { can } from "@core/permissions.ts";
import { ErrorNote, PageHeader } from "@/components/common";
import { DiscoveryBrowser } from "@/components/discovery";

export const metadata = { title: "Supplier discovery" };

export default async function DiscoveryPage() {
  const user = await requireUser();
  const db = await createUserClient();
  const [l, s] = await Promise.all([db.from("discovery_listings").select("*").order("company_name"), db.from("discovery_shortlist").select("listing_id,note")]);
  if (l.error || s.error) return <ErrorNote message={(l.error ?? s.error)!.message} />;
  return (
    <>
      <PageHeader title="Supplier Discovery" description="Pre-vetted global manufacturers to source backup suppliers — filter by product category, country and GFSI certification." />
      <DiscoveryBrowser listings={l.data} shortlisted={s.data.map((x) => x.listing_id)} canEdit={can(user, "edit_records")} />
    </>
  );
}
