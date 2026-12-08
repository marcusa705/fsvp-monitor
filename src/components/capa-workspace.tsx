"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, Loader2, Plus } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";
import { fmtDate, fmtDateTime, label } from "@/lib/format";

type Capa = Record<string, unknown> & { id: string; status: string; severity: string; issue_description: string; due_date: string | null; opened_at: string; closed_at: string | null };
const FIELDS = [["containment", "Containment (immediate action)"], ["root_cause", "Root cause"], ["corrective_action", "Corrective action"], ["preventive_action", "Preventive action"], ["supplier_cap", "Supplier's corrective action plan"], ["closure_verification", "How effectiveness was verified"]] as const;

export function CapaWorkspace({ capa, tasks, updates, users, canEdit, canClose, closeBlocked, supplier }: {
  capa: Capa; tasks: { id: string; title: string; is_done: boolean; due_date: string | null; assignee_id: string | null }[];
  updates: { id: string; update_type: string; body: string; supplier_contact: string | null; created_at: string; author: string }[];
  users: { id: string; full_name: string }[]; canEdit: boolean; canClose: boolean; closeBlocked: string | null; supplier: { id: string; name: string };
}) {
  const router = useRouter();
  const closed = capa.status === "closed";
  const [form, setForm] = useState(() => Object.fromEntries(FIELDS.map(([k]) => [k, (capa[k] as string) ?? ""])));
  const [verified, setVerified] = useState(!!capa.effectiveness_verified);
  const [task, setTask] = useState({ title: "", assignee_id: "", due_date: "" });
  const [upd, setUpd] = useState({ update_type: "supplier_response", body: "", supplier_contact: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<{ ok: boolean; error?: { message: string } }>) => {
    setBusy(key); setError(null);
    const r = await fn();
    setBusy(null);
    if (!r.ok) setError(r.error!.message); else router.refresh();
    return r.ok;
  };
  const save = (status?: string) => run(status ?? "save", () => api(`/api/capa/${capa.id}`, { method: "PATCH", json: { ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || null])), effectiveness_verified: verified, ...(status ? { status } : {}) } }));
  const ro = closed || !canEdit;
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2"><CardHeader><CardTitle className="flex items-center gap-2">Investigation <Badge tone={closed ? "green" : "amber"}>{label(capa.status)}</Badge><Badge tone={capa.severity === "critical" ? "red" : "neutral"}>{label(capa.severity)}</Badge></CardTitle>
        <CardDescription>Opened {fmtDate(capa.opened_at)} · due {fmtDate(capa.due_date)}{capa.closed_at ? ` · closed ${fmtDate(capa.closed_at)}` : ""} · <Link className="underline" href={`/suppliers/${supplier.id}`}>{supplier.name}</Link></CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <p className="rounded-md bg-slate-50 p-3 text-sm">{capa.issue_description}</p>
          {FIELDS.map(([k, l]) => <Field key={k} label={l}><Textarea readOnly={ro} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></Field>)}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={ro} checked={verified} onChange={(e) => setVerified(e.target.checked)} /> Effectiveness verified</label>
          {error ? <ErrorNote message={error} /> : null}
          {!ro ? <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => save()} disabled={!!busy}>{busy === "save" ? <Loader2 className="animate-spin" /> : null}Save</Button>
            {capa.status === "open" ? <Button variant="outline" onClick={() => save("in_progress")}>Mark in progress</Button> : null}
            <Button variant="outline" onClick={() => save("pending_verification")}>Ready for verification</Button>
            {canClose ? <Button variant="success" onClick={() => save("closed")} disabled={!!busy}><CheckCircle2 /> Close CAPA (QI)</Button> : <span className="self-center text-xs text-muted-foreground">{closeBlocked}</span>}
          </div> : null}
        </CardContent></Card>
      <div className="space-y-6">
        <Card><CardHeader><CardTitle>Tasks</CardTitle></CardHeader><CardContent className="space-y-2">
          {tasks.map((t) => (
            <label key={t.id} className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={ro} checked={t.is_done} onChange={(e) => run(t.id, () => api(`/api/capa/${capa.id}/tasks`, { method: "PATCH", json: { task_id: t.id, is_done: e.target.checked } }))} />
              <span className={t.is_done ? "text-muted-foreground line-through" : ""}>{t.title}<span className="block text-xs text-muted-foreground">{users.find((u) => u.id === t.assignee_id)?.full_name ?? "Unassigned"} · due {fmtDate(t.due_date)}</span></span></label>))}
          {!ro ? <div className="space-y-2 border-t border-slate-100 pt-2">
            <Input placeholder="New task" value={task.title} onChange={(e) => setTask({ ...task, title: e.target.value })} />
            <div className="flex gap-2"><NativeSelect value={task.assignee_id} onChange={(e) => setTask({ ...task, assignee_id: e.target.value })}><option value="">Assignee…</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</NativeSelect><Input type="date" value={task.due_date} onChange={(e) => setTask({ ...task, due_date: e.target.value })} /></div>
            <Button size="sm" variant="outline" disabled={!task.title.trim()} onClick={async () => { if (await run("task", () => api(`/api/capa/${capa.id}/tasks`, { method: "POST", json: { title: task.title, assignee_id: task.assignee_id || null, due_date: task.due_date || null } }))) setTask({ title: "", assignee_id: "", due_date: "" }); }}><Plus /> Add task</Button>
          </div> : null}
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Log</CardTitle><CardDescription>Supplier responses, notes and evidence — append-only for inspectors</CardDescription></CardHeader><CardContent className="space-y-3">
          {updates.map((u) => <div key={u.id} className="border-l-2 border-slate-200 pl-3 text-sm"><p className="text-xs text-muted-foreground">{fmtDateTime(u.created_at)} · {label(u.update_type)} · {u.author}{u.supplier_contact ? ` (from ${u.supplier_contact})` : ""}</p><p>{u.body}</p></div>)}
          {canEdit ? <div className="space-y-2 border-t border-slate-100 pt-2">
            <NativeSelect value={upd.update_type} onChange={(e) => setUpd({ ...upd, update_type: e.target.value })}><option value="supplier_response">Supplier response</option><option value="note">Note</option><option value="evidence">Evidence</option></NativeSelect>
            {upd.update_type === "supplier_response" ? <Input placeholder="Supplier contact" value={upd.supplier_contact} onChange={(e) => setUpd({ ...upd, supplier_contact: e.target.value })} /> : null}
            <Textarea placeholder="What happened" value={upd.body} onChange={(e) => setUpd({ ...upd, body: e.target.value })} />
            <Button size="sm" variant="outline" disabled={!upd.body.trim()} onClick={async () => { if (await run("upd", () => api(`/api/capa/${capa.id}/updates`, { method: "POST", json: { ...upd, supplier_contact: upd.supplier_contact || null } }))) setUpd({ ...upd, body: "" }); }}>Add to log</Button>
          </div> : null}
        </CardContent></Card>
      </div>
    </div>
  );
}
