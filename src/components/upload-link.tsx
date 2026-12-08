"use client";
import { useState } from "react";
import { Copy, Link2, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";
import { DOC_TYPES } from "@core/types.ts";
import { label } from "@/lib/format";

/** Magic link: suppliers upload without a seat licence (expiring, use-limited, one supplier). */
export function UploadLinkDialog({ supplierId, supplierName }: { supplierId: string; supplierName: string }) {
  const [types, setTypes] = useState<string[]>(["gfsi_certificate"]);
  const [message, setMessage] = useState("");
  const [days, setDays] = useState(14);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function create() {
    setBusy(true); setError(null);
    const r = await api<{ url: string }>("/api/upload-links", { method: "POST", json: { supplier_id: supplierId, requested_doc_types: types, message: message || null, days } });
    setBusy(false);
    if (!r.ok) setError(r.error.message); else setUrl(r.data.url);
  }
  return (
    <Dialog onOpenChange={(o) => !o && setUrl(null)}>
      <DialogTrigger asChild><Button variant="outline"><Link2 /> Request documents</Button></DialogTrigger>
      <DialogContent title={`Request documents from ${supplierName}`} description="Creates a private upload link. Uploads arrive as 'needs review' and never count toward compliance until your team confirms them.">
        {url ? (
          <div className="space-y-3">
            <p className="text-sm">Send this link to the supplier. It is shown <strong>only once</strong>.</p>
            <div className="flex gap-2"><Input readOnly value={url} onFocus={(e) => e.target.select()} /><Button variant="outline" onClick={() => navigator.clipboard.writeText(url)}><Copy /></Button></div>
          </div>
        ) : (
          <div className="space-y-3">
            <Field label="Documents requested">
              <div className="grid max-h-48 grid-cols-2 gap-1 overflow-y-auto rounded-md border border-slate-200 p-2 text-sm">
                {DOC_TYPES.map((t) => <label key={t} className="flex items-center gap-1.5"><input type="checkbox" checked={types.includes(t)} onChange={(e) => setTypes(e.target.checked ? [...types, t] : types.filter((x) => x !== t))} />{label(t)}</label>)}
              </div>
            </Field>
            <Field label="Message to the supplier (optional)"><Textarea value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
            <Field label="Link valid for (days, max 30)"><Input type="number" min={1} max={30} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>
            {error ? <ErrorNote message={error} /> : null}
            <Button onClick={create} disabled={busy || !types.length}>{busy ? <Loader2 className="animate-spin" /> : null}Create link</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
