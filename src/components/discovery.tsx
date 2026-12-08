"use client";
import { useState } from "react";
import { Star } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Empty } from "@/components/common";
import { api } from "@/components/client-api";
import { HAZARD_CATEGORIES, GFSI_SCHEMES } from "@core/types.ts";
import { country, label } from "@/lib/format";

type Listing = { id: string; company_name: string; country: string; city: string | null; product_categories: string[]; products: string[]; gfsi_certifications: string[]; certification_grades: Record<string, string>; fei_number: string | null; fda_registered: boolean; import_alert_history: boolean; annual_capacity: string | null; export_markets: string[]; description: string | null };

export function DiscoveryBrowser({ listings, shortlisted, canEdit }: { listings: Listing[]; shortlisted: string[]; canEdit: boolean }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [ctry, setCtry] = useState("");
  const [cert, setCert] = useState("");
  const [onlyShort, setOnlyShort] = useState(false);
  const [short, setShort] = useState(new Set(shortlisted));
  const [err, setErr] = useState<string | null>(null);
  const countries = [...new Set(listings.map((l) => l.country))].sort();
  const rows = listings.filter((l) => (!q || `${l.company_name} ${l.products.join(" ")}`.toLowerCase().includes(q.toLowerCase())) && (!cat || l.product_categories.includes(cat)) && (!ctry || l.country === ctry) && (!cert || l.gfsi_certifications.includes(cert)) && (!onlyShort || short.has(l.id)));
  async function toggle(id: string) {
    const on = !short.has(id);
    const r = await api("/api/discovery/shortlist", { method: on ? "POST" : "DELETE", json: { listing_id: id } });
    if (!r.ok) return setErr(r.error.message);
    const n = new Set(short); if (on) n.add(id); else n.delete(id); setShort(n);
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Input className="max-w-xs" placeholder="Search company or product" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <NativeSelect className="w-48" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="">All categories</option>{HAZARD_CATEGORIES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</NativeSelect>
        <NativeSelect className="w-40" value={ctry} onChange={(e) => setCtry(e.target.value)} aria-label="Country"><option value="">All countries</option>{countries.map((c) => <option key={c} value={c}>{country(c)}</option>)}</NativeSelect>
        <NativeSelect className="w-44" value={cert} onChange={(e) => setCert(e.target.value)} aria-label="Certification"><option value="">Any certification</option>{GFSI_SCHEMES.map((c) => <option key={c} value={c}>{label(c)}</option>)}</NativeSelect>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyShort} onChange={(e) => setOnlyShort(e.target.checked)} />Shortlist only ({short.size})</label>
      </div>
      {err ? <p className="text-sm text-red-700" role="alert">{err}</p> : null}
      {!rows.length ? <Empty title="No manufacturers match" /> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{rows.map((l) => (
          <Card key={l.id}><CardContent className="space-y-2 p-5">
            <div className="flex items-start justify-between gap-2"><div><p className="font-semibold">{l.company_name}</p><p className="text-xs text-muted-foreground">{l.city}, {country(l.country)}{l.fei_number ? ` · FEI ${l.fei_number}` : ""}</p></div>
              {canEdit ? <Button size="icon" variant="ghost" onClick={() => toggle(l.id)} aria-label={short.has(l.id) ? "Remove from shortlist" : "Add to shortlist"}><Star className={short.has(l.id) ? "fill-amber-400 text-amber-500" : ""} /></Button> : null}</div>
            <div className="flex flex-wrap gap-1">{l.gfsi_certifications.map((c) => <Badge key={c} tone="green">{label(c)}{l.certification_grades[c] ? ` ${l.certification_grades[c]}` : ""}</Badge>)}{l.fda_registered ? <Badge tone="blue">FDA registered</Badge> : null}{l.import_alert_history ? <Badge tone="amber">Past import alert/refusals</Badge> : null}</div>
            <p className="text-sm">{l.products.join(", ")}</p>
            <p className="text-xs text-muted-foreground">{l.description}</p>
            <p className="text-xs text-muted-foreground">Capacity {l.annual_capacity ?? "—"} · exports to {l.export_markets.join(", ")}</p>
          </CardContent></Card>))}</div>)}
    </div>
  );
}
