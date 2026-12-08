import { requireUser } from "@/lib/session";
import { createUserClient } from "@/lib/supabase/server";
import { can, isSigningQi } from "@core/permissions.ts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ErrorNote, PageHeader } from "@/components/common";
import { UserEditor } from "@/components/user-editor";
import { fmtDate, fmtDateTime, label } from "@/lib/format";

export const metadata = { title: "Settings & QI roster" };

export default async function SettingsPage() {
  const user = await requireUser();
  const db = await createUserClient();
  const [org, users, procs, runs, audit, chain] = await Promise.all([
    db.from("organizations").select("*").single(),
    db.from("users").select("id,full_name,email,role,qi_designated,qi_credentials,is_active").order("full_name"),
    db.from("organization_procedures").select("procedure_key,title,version,status,approved_at,review_due").order("procedure_key"),
    db.from("monitor_runs").select("*").order("started_at", { ascending: false }).limit(8),
    db.from("audit_trail").select("id,created_at,actor_label,entity_type,action,entity_id").order("id", { ascending: false }).limit(25),
    db.rpc("verify_audit_chain", { p_org: user.organization_id }),
  ]);
  const err = org.error ?? users.error ?? procs.error ?? runs.error ?? audit.error;
  if (err) return <ErrorNote message={err.message} />;
  const chainRow = (chain.data as { ok: boolean; entries: number; first_bad_id: number | null }[] | null)?.[0];
  return (
    <>
      <PageHeader title="Settings & QI Roster" description="Organization identity, Qualified Individuals (21 CFR 1.503), user access, written procedures and system health." />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card><CardHeader><CardTitle>FSVP importer</CardTitle><CardDescription>Shown on every inspection export</CardDescription></CardHeader><CardContent className="space-y-1 text-sm">
          <p className="font-medium">{org.data!.name}</p><p>Importer FEI {org.data!.fsvp_importer_fei ?? "—"} · DUNS {org.data!.duns_number ?? "—"}</p><p className="text-muted-foreground">{org.data!.address}</p>
          <p className="text-muted-foreground">{org.data!.us_owner_at_entry ? "U.S. owner or consignee at entry (21 CFR 1.500)" : "Designated U.S. agent acts as FSVP importer"}</p>
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Audit trail</CardTitle><CardDescription>Every change, hash-chained and append-only</CardDescription></CardHeader><CardContent>
          <p className="mb-2 text-sm">{chainRow ? (chainRow.ok ? <Badge tone="green">Chain verified · {chainRow.entries} entries</Badge> : <Badge tone="red">Chain broken at entry {chainRow.first_bad_id}</Badge>) : <Badge tone="amber">Could not verify: {chain.error?.message}</Badge>}</p>
          <div className="max-h-56 overflow-y-auto text-xs">{audit.data!.map((a) => <p key={a.id} className="border-b border-slate-100 py-1"><span className="text-muted-foreground">{fmtDateTime(a.created_at)}</span> · {a.actor_label ?? "system"} · {a.action} {a.entity_type}</p>)}</div>
        </CardContent></Card>
      </div>
      <Card className="mt-6"><CardHeader><CardTitle>Users & Qualified Individuals</CardTitle><CardDescription>Only QIs (or Admins designated as QI) with qualifications on file can sign plans, evaluations and close CAPAs. Enforced in the database, not just here.</CardDescription></CardHeader><CardContent>
        <Table><THead><TR><TH>Name</TH><TH>Role</TH><TH>Can sign</TH><TH>Qualification basis</TH><TH>Languages</TH><TH /></TR></THead><TBody>
          {users.data!.map((u) => {
            const c = (u.qi_credentials ?? {}) as Record<string, unknown>;
            return <TR key={u.id}><TD><div className="font-medium">{u.full_name}</div><div className="text-xs text-muted-foreground">{u.email}{u.is_active ? "" : " · inactive"}</div></TD><TD>{label(u.role)}{u.qi_designated ? " + QI" : ""}</TD>
              <TD>{isSigningQi({ role: u.role, qi_designated: u.qi_designated, qi_credentials: c }) ? <Badge tone="green">Yes</Badge> : <Badge>No</Badge>}</TD>
              <TD className="max-w-xs text-xs">{(c.basis as string) ?? "—"}{c.credential_expires ? <div className="text-muted-foreground">expires {fmtDate(c.credential_expires as string)}</div> : null}</TD>
              <TD className="text-xs">{Array.isArray(c.languages) ? (c.languages as string[]).join(", ") : "—"}</TD>
              <TD className="text-right">{can(user, "manage_users") || u.id === user.id ? <UserEditor user={u} isAdmin={can(user, "manage_users")} isSelf={u.id === user.id} /> : null}</TD></TR>;
          })}
        </TBody></Table>
      </CardContent></Card>
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card><CardHeader><CardTitle>Written FSVP procedures</CardTitle></CardHeader><CardContent className="space-y-1 text-sm">
          {procs.data!.map((p) => <p key={p.procedure_key + p.version} className="flex justify-between"><span>{p.title} v{p.version}</span><Badge tone={p.status === "approved" ? "green" : "amber"}>{label(p.status)}{p.review_due ? ` · review ${fmtDate(p.review_due)}` : ""}</Badge></p>)}
        </CardContent></Card>
        <Card><CardHeader><CardTitle>FDA monitor runs</CardTitle><CardDescription>Daily at 06:17 UTC (Edge Function); admins can also run it on demand</CardDescription></CardHeader><CardContent className="space-y-1 text-xs">
          {runs.data!.map((r) => <p key={r.id} className="flex justify-between border-b border-slate-100 py-1"><span>{fmtDateTime(r.started_at)} · {label(r.trigger_source)}</span><span>{r.suppliers_checked} checked · {r.new_events} new · {r.alerts_created} alerts <Badge tone={r.status === "succeeded" ? "green" : r.status === "partial" ? "amber" : "red"}>{label(r.status)}</Badge></span></p>)}
        </CardContent></Card>
      </div>
    </>
  );
}
