"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { api } from "@/components/client-api";

/** Confirm or reject an FDA record that was matched by firm name (Vettly 1 "confirm match"). */
export function MatchReview({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const act = async (decision: "confirm" | "reject") => {
    const r = await api(`/api/fda-events/${eventId}/review`, { method: "POST", json: { decision } });
    if (!r.ok) setErr(r.error.message); else router.refresh();
  };
  return (
    <span className="inline-flex items-center gap-1">
      <Button size="sm" variant="outline" onClick={() => act("confirm")}>It&apos;s our supplier</Button>
      <Button size="sm" variant="ghost" onClick={() => act("reject")}>Not a match</Button>
      {err ? <span className="text-xs text-red-700" role="alert">{err}</span> : null}
    </span>
  );
}

/** Import alerts have no FDA API: record a manual check (Vettly 1). */
export function ImportAlertCheck({ supplierId, country }: { supplierId: string; country: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState<"none" | "listed" | null>(null);
  const [form, setForm] = useState({ alert_number: "", note: "" });
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const r = await api(`/api/suppliers/${supplierId}/import-alert-check`, { method: "POST", json: { listed: open === "listed", ...form } });
    if (!r.ok) return setErr(r.error.message);
    setOpen(null); router.refresh();
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" asChild><a href={`https://www.accessdata.fda.gov/cms_ia/ialist.html`} target="_blank" rel="noopener">Check FDA import alerts{country ? ` (${country})` : ""} ↗</a></Button>
        <Button size="sm" variant="outline" onClick={() => setOpen("none")}>Checked — not listed</Button>
        <Button size="sm" variant="destructive" onClick={() => setOpen("listed")}>Record an import alert</Button>
      </div>
      {open ? (
        <div className="grid gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-2">
          {open === "listed" ? <Field label="Import alert number"><Input placeholder="e.g. 16-129" value={form.alert_number} onChange={(e) => setForm({ ...form, alert_number: e.target.value })} /></Field> : null}
          <Field label="Note" className={open === "listed" ? "" : "sm:col-span-2"}><Textarea className="min-h-9" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
          <div className="flex gap-2 sm:col-span-2"><Button size="sm" onClick={save}>Save</Button><Button size="sm" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>{err ? <span className="text-xs text-red-700">{err}</span> : null}</div>
        </div>
      ) : null}
    </div>
  );
}
