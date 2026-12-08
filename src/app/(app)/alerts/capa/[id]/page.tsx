import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { can, whyNot } from "@core/permissions.ts";
import { ErrorNote, PageHeader } from "@/components/common";
import { CapaWorkspace } from "@/components/capa-workspace";

export default async function CapaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser();
  const db = await createUserClient();
  const [c, tasks, updates, users] = await Promise.all([
    db.from("capa_records").select("*,suppliers(id,name),regulatory_alerts(title,fda_reference_id)").eq("id", id).maybeSingle(),
    db.from("capa_tasks").select("*").eq("capa_id", id).order("created_at"),
    db.from("capa_updates").select("*,users:author_id(full_name)").eq("capa_id", id).order("created_at"),
    db.from("users").select("id,full_name").eq("is_active", true).order("full_name"),
  ]);
  const err = c.error ?? tasks.error ?? updates.error ?? users.error;
  if (err) return <ErrorNote message={err.message} />;
  if (!c.data) notFound();
  const s = c.data.suppliers as unknown as { id: string; name: string };
  const alert = c.data.regulatory_alerts as unknown as { title: string; fda_reference_id: string } | null;
  return (
    <>
      <div className="mb-1 text-sm text-muted-foreground"><Link className="hover:underline" href="/alerts">Alerts & CAPA</Link> / CAPA</div>
      <PageHeader title={c.data.title} description={`${s.name}${alert ? ` · from alert: ${alert.title} (${alert.fda_reference_id})` : ""}`} />
      <CapaWorkspace capa={c.data} tasks={tasks.data!} updates={updates.data!.map((u) => ({ ...u, author: (u.users as unknown as { full_name: string } | null)?.full_name ?? "—" }))}
        users={users.data!} canEdit={can(user, "edit_records")} canClose={can(user, "close_capa")} closeBlocked={whyNot(user, "close_capa")} supplier={s} />
    </>
  );
}
