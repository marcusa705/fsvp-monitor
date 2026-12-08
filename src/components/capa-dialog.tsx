"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPlus, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";

/** Open a CAPA from an alert, a failed verification, or by hand. */
export function OpenCapaDialog({ supplierId, alertId, defaultTitle, size }: { supplierId: string; alertId?: string; defaultTitle?: string; size?: "sm" | "default" }) {
  const router = useRouter();
  const [f, setF] = useState({ title: defaultTitle ?? "", issue_description: "", severity: "major", due_date: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fe, setFe] = useState<Record<string, string>>({});
  async function save() {
    setBusy(true); setError(null);
    const r = await api<{ id: string }>("/api/capa", { method: "POST", json: { supplier_id: supplierId, alert_id: alertId ?? null, title: f.title, issue_description: f.issue_description, severity: f.severity, due_date: f.due_date || null, source_type: alertId ? "fda_finding" : "other" } });
    setBusy(false);
    if (!r.ok) { setError(r.error.message); setFe(r.error.fieldErrors ?? {}); return; }
    router.push(`/alerts/capa/${r.data.id}`);
  }
  return (
    <Dialog>
      <DialogTrigger asChild><Button size={size} variant="outline"><ClipboardPlus /> Open CAPA</Button></DialogTrigger>
      <DialogContent title="Open a corrective action (CAPA)" description="21 CFR 1.508: document the problem, root cause, correction and how you verified it worked.">
        <div className="space-y-3">
          <Field label="Title" error={fe.title}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="What happened" error={fe.issue_description}><Textarea value={f.issue_description} onChange={(e) => setF({ ...f, issue_description: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Severity"><NativeSelect value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}><option value="minor">Minor</option><option value="major">Major</option><option value="critical">Critical</option></NativeSelect></Field>
            <Field label="Due date"><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></Field>
          </div>
          {error ? <ErrorNote message={error} /> : null}
          <Button onClick={save} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}Open CAPA</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
