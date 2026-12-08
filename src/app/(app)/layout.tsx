import Link from "next/link";
import { redirect } from "next/navigation";
import { Clock, LogOut } from "lucide-react";
import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/sidebar";
import { Badge } from "@/components/ui/badge";
import { fmtDate, isoDaysFromNow, label } from "@/lib/format";

async function signOut() {
  "use server";
  const db = await createUserClient();
  await db.auth.signOut();
  redirect("/login");
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const db = await createUserClient();
  const soon = isoDaysFromNow(30);
  const [alerts, due] = await Promise.all([
    db.from("regulatory_alerts").select("id", { count: "exact", head: true }).neq("status", "resolved"),
    db.from("v_due_items").select("kind,supplier_id,supplier_name,item,due_on").lte("due_on", soon).order("due_on").limit(12),
  ]);
  return (
    <div className="flex min-h-screen">
      <Sidebar orgName={user.organization_name} openAlerts={alerts.count ?? 0} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-6">
          <details className="relative">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md border border-slate-200 px-3 py-1.5 text-sm hover:bg-slate-50">
              <Clock className="h-4 w-4 text-expiring" /> Due in 30 days <Badge tone={due.data?.length ? "amber" : "green"}>{due.data?.length ?? 0}</Badge>
            </summary>
            <div className="absolute left-0 z-30 mt-2 w-96 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
              {due.error ? <p className="p-2 text-sm text-red-700">Could not load due items: {due.error.message}</p> : null}
              {(due.data ?? []).map((d, i) => (
                <Link key={i} href={`/suppliers/${d.supplier_id}`} className="block rounded px-2 py-1.5 text-sm hover:bg-slate-50">
                  <span className="font-medium">{d.supplier_name}</span>: {d.item}
                  <span className={`ml-1 text-xs ${d.due_on < new Date().toISOString().slice(0, 10) ? "text-red-700" : "text-muted-foreground"}`}>({fmtDate(d.due_on)})</span>
                </Link>
              ))}
              {!due.error && !due.data?.length ? <p className="p-2 text-sm text-muted-foreground">Nothing due. 🎉</p> : null}
            </div>
          </details>
          <div className="flex items-center gap-3 text-sm">
            <div className="text-right leading-tight"><div className="font-medium">{user.full_name}</div><div className="text-xs text-muted-foreground">{label(user.role)}{user.qi_designated ? " · QI" : ""}</div></div>
            <form action={signOut}><button className="rounded-md p-2 text-slate-500 hover:bg-slate-100" aria-label="Sign out" title="Sign out"><LogOut className="h-4 w-4" /></button></form>
          </div>
        </header>
        <main className="flex-1 p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
