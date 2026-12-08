"use client";
import { useState } from "react";
import Link from "next/link";
import { Input, NativeSelect } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Empty, ExpiryBadge } from "@/components/common";
import { UploadDrawer } from "@/components/upload-drawer";
import { DOC_TYPES } from "@core/types.ts";
import type { ExtractionResult } from "@core/extraction.ts";
import { fmtDate, label } from "@/lib/format";

type Row = { id: string; title: string; doc_type: string; supplier_id: string; supplier_name: string; product_name: string | null; issue_date: string | null; expiry_date: string | null; certifying_body: string | null; gfsi_scheme: string | null; audit_grade: string | null; language: string; has_english_translation: boolean; status: string; expiry_state: string; days_to_expiry: number | null; source: string; ai_extracted_metadata_json: unknown; extraction_error: string | null };

export function DocumentVault({ rows, suppliers, products, canEdit, initialExpiring }: { rows: Row[]; suppliers: { id: string; name: string }[]; products: { id: string; name: string; supplier_id: string }[]; canEdit: boolean; initialExpiring: boolean }) {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [state, setState] = useState(initialExpiring ? "expiring" : "");
  const filtered = rows.filter((r) =>
    (!q || `${r.title} ${r.supplier_name} ${r.certifying_body ?? ""}`.toLowerCase().includes(q.toLowerCase())) && (!type || r.doc_type === type) &&
    (!state || (state === "expiring" ? ["expiring_7", "expiring_30"].includes(r.expiry_state) : state === "review" ? r.status === "pending_review" : r.expiry_state === state)));
  const isAi = (v: unknown): v is ExtractionResult => !!v && typeof v === "object" && "values" in v && "confidence" in v;
  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap gap-2 border-b border-slate-200 p-3">
        <Input className="max-w-xs" placeholder="Search title, supplier, certifier" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search documents" />
        <NativeSelect className="w-56" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="">All types</option>{DOC_TYPES.map((t) => <option key={t} value={t}>{label(t)}</option>)}</NativeSelect>
        <NativeSelect className="w-52" value={state} onChange={(e) => setState(e.target.value)} aria-label="Status"><option value="">Any status</option><option value="review">Needs review</option><option value="expiring">Expiring within 30 days</option><option value="expiring_60">Expiring within 60 days</option><option value="expired">Expired</option><option value="valid">Valid</option></NativeSelect>
      </div>
      {!filtered.length ? <div className="p-6"><Empty title="No documents match" /></div> : (
        <Table><THead><TR><TH>Document</TH><TH>Supplier</TH><TH>Type</TH><TH>Issued</TH><TH>Expires</TH><TH>Status</TH><TH /></TR></THead><TBody>
          {filtered.map((d) => (
            <TR key={d.id}>
              <TD><div className="font-medium">{d.title}</div><div className="text-xs text-muted-foreground">{[d.certifying_body, d.gfsi_scheme ? `${label(d.gfsi_scheme)} ${d.audit_grade ?? ""}` : null, d.product_name, d.source === "supplier_portal" ? "uploaded by supplier" : null, d.language !== "English" && !d.has_english_translation ? `${d.language}, no English translation` : null].filter(Boolean).join(" · ")}</div></TD>
              <TD><Link className="hover:underline" href={`/suppliers/${d.supplier_id}`}>{d.supplier_name}</Link></TD>
              <TD>{label(d.doc_type)}</TD><TD>{fmtDate(d.issue_date)}</TD><TD>{fmtDate(d.expiry_date)}</TD>
              <TD><ExpiryBadge state={d.expiry_state} days={d.days_to_expiry} /></TD>
              <TD className="text-right">{d.status === "pending_review" && canEdit ? (
                <UploadDrawer suppliers={suppliers} products={products} pending={{ id: d.id, title: d.title, supplier_id: d.supplier_id, ai: isAi(d.ai_extracted_metadata_json) ? d.ai_extracted_metadata_json : null, extraction_error: d.extraction_error }} trigger={<Button size="sm">Review</Button>} />
              ) : <a className="text-sm underline" href={`/api/documents/${d.id}/file`} target="_blank" rel="noopener">Open</a>}</TD>
            </TR>))}
        </TBody></Table>)}
    </div>
  );
}
