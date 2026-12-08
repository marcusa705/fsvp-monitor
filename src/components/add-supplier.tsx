"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { ErrorNote } from "@/components/common";
import { api } from "@/components/client-api";
import { COUNTRY } from "@/lib/format";
import type { FirmSearchHit } from "@core/fda-source.ts";

/** Add a supplier, optionally picking the firm from FDA records (Vettly 1 type-ahead). */
export function AddSupplierDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: "", country: "", fei_number: "", duns_number: "", address: "", supplier_type: "unknown", contact_name: "", contact_email: "" });
  const [hits, setHits] = useState<FirmSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fe, setFe] = useState<Record<string, string>>({});
  const [source, setSource] = useState<"manual" | "fda_search">("manual");

  useEffect(() => {
    if (f.name.trim().length < 3 || source === "fda_search") return;
    const t = setTimeout(async () => {
      setSearching(true);
      const r = await api<FirmSearchHit[]>(`/api/fda/search?q=${encodeURIComponent(f.name)}${f.country ? `&country=${f.country}` : ""}`);
      setSearching(false);
      setHits(r.ok ? r.data : []);
    }, 400);
    return () => clearTimeout(t);
  }, [f.name, f.country, source]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setF({ ...f, [k]: e.target.value }); if (k === "name") setSource("manual"); };
  async function save() {
    setBusy(true); setError(null); setFe({});
    const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() === "" ? null : v.trim()]));
    const r = await api<{ id: string }>("/api/suppliers", { method: "POST", json: { ...body, source } });
    setBusy(false);
    if (!r.ok) { setError(r.error.message); setFe(r.error.fieldErrors ?? {}); return; }
    setOpen(false);
    router.push(`/suppliers/${r.data.id}`);
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button><Plus /> Add supplier</Button></DialogTrigger>
      <DialogContent title="Add a foreign supplier" description="Start typing the company name: matching firms from FDA records appear so you can pick the right FEI.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Company name" error={fe.name} className="sm:col-span-2">
            <Input value={f.name} onChange={set("name")} aria-invalid={!!fe.name} autoFocus />
            {searching ? <p className="text-xs text-muted-foreground"><Loader2 className="inline h-3 w-3 animate-spin" /> Searching FDA records…</p> : null}
            {hits.length && f.name.trim().length >= 3 && source !== "fda_search" ? (
              <ul className="mt-1 max-h-48 overflow-y-auto rounded-md border border-slate-200 text-sm">
                {hits.map((h) => (
                  <li key={h.fei ?? h.name}><button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setF({ ...f, name: h.name, country: h.country ?? f.country, fei_number: h.fei ?? "", address: h.address ?? f.address }); setSource("fda_search"); setHits([]); }}>
                    <span className="font-medium">{h.name}</span> <span className="text-xs text-muted-foreground">FEI {h.fei} · {h.city}, {h.country} · {h.inspections} inspections · {h.refusals} refusals</span>
                  </button></li>
                ))}
              </ul>
            ) : null}
          </Field>
          <Field label="Country" error={fe.country}>
            <NativeSelect value={f.country} onChange={set("country")} aria-invalid={!!fe.country}><option value="">Choose…</option>{Object.entries(COUNTRY).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</NativeSelect>
          </Field>
          <Field label="Supplier type"><NativeSelect value={f.supplier_type} onChange={set("supplier_type")}><option value="manufacturer">Manufacturer / grower</option><option value="trader">Trader / exporter</option><option value="unknown">Not confirmed</option></NativeSelect></Field>
          <Field label="FDA FEI number" error={fe.fei_number} hint="Needed to check inspections, 483s and warning letters"><Input value={f.fei_number} onChange={set("fei_number")} inputMode="numeric" /></Field>
          <Field label="DUNS" error={fe.duns_number}><Input value={f.duns_number} onChange={set("duns_number")} inputMode="numeric" /></Field>
          <Field label="Address" className="sm:col-span-2"><Input value={f.address} onChange={set("address")} /></Field>
          <Field label="Contact name"><Input value={f.contact_name} onChange={set("contact_name")} /></Field>
          <Field label="Contact email" error={fe.contact_email}><Input type="email" value={f.contact_email} onChange={set("contact_email")} /></Field>
        </div>
        {error ? <ErrorNote className="mt-3" message={error} /> : null}
        <div className="mt-4 flex justify-end gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={save} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : null}Add supplier</Button></div>
      </DialogContent>
    </Dialog>
  );
}
