"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { Dialog, SheetContent } from "@/components/ui/dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { ApprovalBadge, Empty, StatusBadge, TierBadge } from "@/components/common";
import { country, fmtDate, label } from "@/lib/format";

export interface RosterRow {
  id: string; name: string; country: string | null; fei_number: string | null; duns_number: string | null; fda_reg_status: string;
  risk_score: number | null; risk_tier: string | null; status: string; approval_status: string; next_due_date: string | null;
  product_categories: string[]; product_count: number; open_alerts: number; critical_alerts: number; active_holds: number;
  archived_at: string | null; contact_name: string | null; contact_email: string | null; last_checked_at: string | null;
  risk_breakdown_json: { status_reasons?: string[] } | null;
}

export function SupplierRoster({ rows }: { rows: RosterRow[] }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [tier, setTier] = useState("");
  const [ctry, setCtry] = useState("");
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState<RosterRow | null>(null);
  const countries = useMemo(() => [...new Set(rows.map((r) => r.country).filter(Boolean))].sort() as string[], [rows]);
  const filtered = rows.filter((r) =>
    (archived ? !!r.archived_at : !r.archived_at) &&
    (!status || r.status === status) && (!tier || r.risk_tier === tier) && (!ctry || r.country === ctry) &&
    (!q || `${r.name} ${r.fei_number ?? ""} ${r.product_categories.join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
        <div className="relative min-w-56 flex-1"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><Input className="pl-8" placeholder="Search name, FEI or product category" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search suppliers" /></div>
        <NativeSelect className="w-44" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Compliance status">
          <option value="">All statuses</option><option value="Compliant">Compliant</option><option value="Action_Required">Action required</option><option value="High_Risk">High risk</option><option value="Pending">Pending</option>
        </NativeSelect>
        <NativeSelect className="w-36" value={tier} onChange={(e) => setTier(e.target.value)} aria-label="Risk tier">
          <option value="">All tiers</option>{["Low", "Medium", "High", "Critical"].map((t) => <option key={t}>{t}</option>)}
        </NativeSelect>
        <NativeSelect className="w-36" value={ctry} onChange={(e) => setCtry(e.target.value)} aria-label="Country">
          <option value="">All countries</option>{countries.map((c) => <option key={c} value={c}>{country(c)}</option>)}
        </NativeSelect>
        <label className="flex items-center gap-1.5 text-sm text-slate-600"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Archived</label>
      </div>
      {filtered.length === 0 ? <div className="p-6"><Empty title="No suppliers match these filters" /></div> : (
        <Table>
          <THead><TR><TH>Supplier</TH><TH>Country</TH><TH>FEI</TH><TH>Product categories</TH><TH>Risk</TH><TH>Compliance</TH><TH>Next verification due</TH></TR></THead>
          <TBody>
            {filtered.map((r) => (
              <TR key={r.id} className="cursor-pointer" onClick={() => setOpen(r)}>
                <TD><div className="font-medium text-slate-900">{r.name}</div><div className="mt-0.5 flex gap-1"><ApprovalBadge status={r.approval_status} />{r.critical_alerts ? <span className="text-xs text-red-700">{r.critical_alerts} critical alert{r.critical_alerts > 1 ? "s" : ""}</span> : null}{r.active_holds ? <span className="text-xs text-red-700">· on hold</span> : null}</div></TD>
                <TD>{country(r.country)}</TD>
                <TD className="font-mono text-xs">{r.fei_number ?? <span className="text-expiring">Needs FEI</span>}</TD>
                <TD className="max-w-52 text-xs text-slate-600">{r.product_categories.map(label).join(", ") || "—"}</TD>
                <TD><TierBadge tier={r.risk_tier} score={r.risk_score} /></TD>
                <TD><StatusBadge status={r.status} /></TD>
                <TD className={r.next_due_date && r.next_due_date < today ? "font-medium text-red-700" : ""}>{fmtDate(r.next_due_date)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        {open ? (
          <SheetContent title={open.name} description={`${country(open.country)} · FEI ${open.fei_number ?? "not on file"}`}>
            <div className="space-y-5 text-sm">
              <div className="flex flex-wrap gap-2"><StatusBadge status={open.status} /><TierBadge tier={open.risk_tier} score={open.risk_score} /><ApprovalBadge status={open.approval_status} /></div>
              {open.risk_breakdown_json?.status_reasons?.length ? (
                <div><h4 className="mb-1 text-xs font-semibold uppercase text-slate-500">Why</h4><ul className="list-disc pl-5">{open.risk_breakdown_json.status_reasons.map((x) => <li key={x}>{x}</li>)}</ul></div>
              ) : null}
              <dl className="grid grid-cols-2 gap-3">
                <div><dt className="text-xs text-muted-foreground">DUNS</dt><dd>{open.duns_number ?? "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">FDA registration</dt><dd>{label(open.fda_reg_status)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Products</dt><dd>{open.product_count}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Open alerts</dt><dd>{open.open_alerts}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Contact</dt><dd>{open.contact_name ?? "—"}<br /><span className="text-xs">{open.contact_email}</span></dd></div>
                <div><dt className="text-xs text-muted-foreground">Last FDA check</dt><dd>{fmtDate(open.last_checked_at)}</dd></div>
              </dl>
              <div className="flex gap-2">
                <Button asChild><Link href={`/suppliers/${open.id}`}>Open supplier workspace</Link></Button>
                {open.fei_number ? <Button variant="outline" asChild><a href={`https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=${open.fei_number}`} target="_blank" rel="noopener">FDA firm profile <ExternalLink /></a></Button> : null}
              </div>
            </div>
          </SheetContent>
        ) : null}
      </Dialog>
    </div>
  );
}
