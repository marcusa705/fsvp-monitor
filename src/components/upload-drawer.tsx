"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileUp, Loader2, Sparkles, TriangleAlert } from "lucide-react";
import { Dialog, DialogTrigger, SheetContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";
import { DOC_TYPES, GFSI_SCHEMES } from "@core/types.ts";
import { EXTRACTED_FIELDS, suggestExpiry, type ExtractionResult } from "@core/extraction.ts";
import { label } from "@/lib/format";

type Pending = { id: string; title: string; supplier_id: string; ai: ExtractionResult | null; extraction_error: string | null };
const blank = { title: "", product_id: "", doc_type: "other", issue_date: "", expiry_date: "", certifying_body: "", facility_name: "", audit_score: "", audit_grade: "", gfsi_scheme: "", reference_no: "", language: "English", has_english_translation: true };

/**
 * Step 1 upload → AI extraction proposes values (never saved as a record).
 * Step 2 a person reviews every field and confirms → the document becomes active.
 * Can also be opened directly on an existing pending upload (e.g. from the supplier portal).
 */
export function UploadDrawer({ suppliers, products, defaultSupplierId, pending, trigger }: {
  suppliers: { id: string; name: string }[];
  products: { id: string; name: string; supplier_id: string }[];
  defaultSupplierId?: string;
  pending?: Pending;
  trigger?: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState(defaultSupplierId ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [doc, setDoc] = useState<Pending | null>(pending ?? null);
  const [form, setForm] = useState(() => (pending ? fromAi(pending) : blank));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fe, setFe] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);

  function fromAi(p: Pending) {
    const v = p.ai?.values;
    return { ...blank, title: p.title, doc_type: v?.doc_type ?? "other", issue_date: v?.issue_date ?? "", expiry_date: v?.expiry_date ?? "", certifying_body: v?.certifying_body ?? "", facility_name: v?.facility_name ?? "", audit_score: v?.audit_score?.toString() ?? "", audit_grade: v?.audit_grade ?? "", gfsi_scheme: v?.gfsi_scheme ?? "", reference_no: v?.reference_no ?? "", language: v?.language ?? "English" };
  }
  async function upload() {
    if (!file || !supplierId) return setError("Choose a supplier and a file");
    setBusy(true); setError(null);
    const fd = new FormData();
    fd.set("file", file); fd.set("supplier_id", supplierId);
    const r = await api<Pending>("/api/documents/upload", { method: "POST", body: fd });
    setBusy(false);
    if (!r.ok) return setError(r.error.message);
    setDoc(r.data); setForm(fromAi(r.data));
  }
  async function confirm() {
    if (!doc) return;
    setBusy(true); setError(null); setFe({});
    const n = (s: string) => (s.trim() === "" ? null : s.trim());
    const r = await api(`/api/documents/${doc.id}/confirm`, { method: "POST", json: {
      title: form.title, product_id: n(form.product_id), doc_type: form.doc_type, issue_date: n(form.issue_date), expiry_date: n(form.expiry_date),
      certifying_body: n(form.certifying_body), facility_name: n(form.facility_name), audit_score: form.audit_score ? Number(form.audit_score) : null,
      audit_grade: n(form.audit_grade), gfsi_scheme: n(form.gfsi_scheme), reference_no: n(form.reference_no), language: n(form.language),
      has_english_translation: form.has_english_translation,
    } });
    setBusy(false);
    if (!r.ok) { setError(r.error.message); setFe(r.error.fieldErrors ?? {}); return; }
    setDone(true); router.refresh();
  }
  async function reject() {
    if (!doc) return;
    const reason = prompt("Why is this document rejected?");
    if (!reason) return;
    const r = await api(`/api/documents/${doc.id}/reject`, { method: "POST", json: { reason } });
    if (!r.ok) setError(r.error.message); else { setOpen(false); router.refresh(); }
  }
  const conf = (k: (typeof EXTRACTED_FIELDS)[number]) => {
    const c = doc?.ai?.confidence[k];
    const aiVal = doc?.ai?.values[k];
    if (aiVal === null || aiVal === undefined || c === undefined) return null;
    return <Badge tone={c >= 0.8 ? "green" : c >= 0.6 ? "amber" : "red"} className="ml-1 px-1.5 py-0 text-[10px]"><Sparkles className="h-2.5 w-2.5" />AI {Math.round(c * 100)}%</Badge>;
  };
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });
  const suggested = suggestExpiry(form.doc_type as (typeof DOC_TYPES)[number], form.issue_date || null);
  const supplierProducts = products.filter((p) => p.supplier_id === (doc?.supplier_id ?? supplierId));

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o && done) { setDone(false); setDoc(pending ?? null); setFile(null); setForm(pending ? fromAi(pending) : blank); } }}>
      <DialogTrigger asChild>{trigger ?? <Button><FileUp /> Upload document</Button>}</DialogTrigger>
      <SheetContent title={doc ? "Review and confirm" : "Upload a compliance document"} description="AI reads the document and proposes values. Nothing is saved as a compliance record until you confirm.">
        {done ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center"><CheckCircle2 className="h-10 w-10 text-compliant" /><p className="font-medium">Confirmed and filed.</p><p className="text-sm text-muted-foreground">Your confirmation and every edit to the AI proposal are in the audit trail.</p></div>
        ) : !doc ? (
          <div className="space-y-4">
            <Field label="Supplier"><NativeSelect value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">Choose…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</NativeSelect></Field>
            <Field label="File" hint="PDF, JPG or PNG for AI extraction (Word/Excel accepted, entered manually). Max 25 MB.">
              <Input type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </Field>
            {error ? <ErrorNote message={error} /> : null}
            <Button onClick={upload} disabled={busy || !file || !supplierId}>{busy ? <><Loader2 className="animate-spin" /> Reading document…</> : <><Sparkles /> Upload and extract</>}</Button>
          </div>
        ) : (
          <div className="space-y-4">
            {doc.extraction_error ? <div className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><TriangleAlert className="h-4 w-4 shrink-0" />AI extraction failed: {doc.extraction_error}. Enter the details manually.</div> : null}
            {doc.ai?.warnings.length ? <ul className="rounded-md bg-slate-50 p-3 text-xs text-slate-600">{doc.ai.warnings.map((w) => <li key={w}>• {w}</li>)}</ul> : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Title" error={fe.title} className="sm:col-span-2"><Input value={form.title} onChange={set("title")} /></Field>
              <Field label="Document type" error={fe.doc_type}><span className="-mt-1">{conf("doc_type")}</span><NativeSelect value={form.doc_type} onChange={set("doc_type")}>{DOC_TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}</NativeSelect></Field>
              <Field label="Product (optional)"><NativeSelect value={form.product_id} onChange={set("product_id")}><option value="">All products from this supplier</option>{supplierProducts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</NativeSelect></Field>
              <Field label="Issue date" error={fe.issue_date}><span className="-mt-1">{conf("issue_date")}</span><Input type="date" value={form.issue_date} onChange={set("issue_date")} /></Field>
              <Field label="Expiry date" error={fe.expiry_date} hint={!form.expiry_date && suggested ? `Typical validity → ${suggested}` : undefined}><span className="-mt-1">{conf("expiry_date")}</span><Input type="date" value={form.expiry_date} onChange={set("expiry_date")} /></Field>
              <Field label="Certifying body / lab" error={fe.certifying_body}><span className="-mt-1">{conf("certifying_body")}</span><Input value={form.certifying_body} onChange={set("certifying_body")} /></Field>
              <Field label="Facility name"><span className="-mt-1">{conf("facility_name")}</span><Input value={form.facility_name} onChange={set("facility_name")} /></Field>
              <Field label="GFSI scheme" error={fe.gfsi_scheme}><span className="-mt-1">{conf("gfsi_scheme")}</span><NativeSelect value={form.gfsi_scheme} onChange={set("gfsi_scheme")}><option value="">—</option>{GFSI_SCHEMES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</NativeSelect></Field>
              <Field label="Audit grade / score" error={fe.audit_score}><span className="-mt-1">{conf("audit_grade")}</span><div className="flex gap-2"><Input placeholder="Grade" value={form.audit_grade} onChange={set("audit_grade")} /><Input placeholder="Score" inputMode="decimal" value={form.audit_score} onChange={set("audit_score")} /></div></Field>
              <Field label="Reference no."><Input value={form.reference_no} onChange={set("reference_no")} /></Field>
              <Field label="Language" error={fe.has_english_translation}><span className="-mt-1">{conf("language")}</span><Input value={form.language} onChange={set("language")} /></Field>
              {!/^english$/i.test(form.language.trim()) ? (
                <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.has_english_translation} onChange={set("has_english_translation")} /> An English translation is available (21 CFR 1.510(b))</label>
              ) : null}
            </div>
            {error ? <ErrorNote message={error} /> : null}
            <div className="flex justify-between gap-2 border-t border-slate-200 pt-4">
              <Button variant="ghost" onClick={reject}>Reject document</Button>
              <Button variant="success" onClick={confirm} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} I have checked these values — confirm</Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Dialog>
  );
}
