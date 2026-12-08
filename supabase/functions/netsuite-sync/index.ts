/**
 * netsuite-sync — ported from Vettly 1 (it created 37 of VICS Foods' 50 suppliers).
 *  - Pulls active non-US vendors + FEI from NetSuite (SuiteQL) into suppliers (source 'netsuite').
 *  - Pushes each supplier's FSVP approval status to vendor field custentity_fsvp_status.
 *  - Never deletes anything in either system. {"dry_run": true} previews changes.
 * Single organization per deployment: NETSUITE_ORG_ID (Vettly 1 had one company, so the
 * multi-subsidiary mapping was not carried over).
 */
import { mostCautious, netsuiteAuthHeader, normalizeFei, TO_NETSUITE } from "../_shared/core/netsuite.ts";
import type { ApprovalStatus } from "../_shared/core/types.ts";
import { errorMessage } from "../_shared/core/result.ts";
import { authorize, errorResponse, json, serviceClient } from "../_shared/http.ts";

const env = (k: string) => Deno.env.get(k);
const QUERIES = [
  `SELECT v.id, v.companyname, v.entityid, v.custentity_fei_number AS fei, v.custentity_fsvp_status AS ns_status, ea.country, ea.addr1, ea.city, ea.state
     FROM vendor v JOIN entityaddress ea ON ea.nkey = v.defaultbillingaddress
    WHERE v.isinactive = 'F' AND ea.country IS NOT NULL AND ea.country <> 'US'`,
  `SELECT v.id, v.companyname, v.entityid, v.custentity_fei_number AS fei, v.custentity_fsvp_status AS ns_status, a.country, a.addr1, a.city, a.state
     FROM vendor v JOIN vendoraddressbook ab ON ab.entity = v.id AND ab.defaultbilling = 'T'
     JOIN vendoraddressbookentityaddress a ON a.nkey = ab.addressbookaddress
    WHERE v.isinactive = 'F' AND a.country IS NOT NULL AND a.country <> 'US'`,
];

Deno.serve(async (req) => {
  try {
    const db = serviceClient();
    const caller = await authorize(req, db);
    if ("code" in caller) return errorResponse(caller);
    const orgId = caller.kind === "admin" ? caller.organizationId : env("NETSUITE_ORG_ID");
    const creds = { account: env("NS_ACCOUNT_ID") ?? "", consumerKey: env("NS_CONSUMER_KEY") ?? "", consumerSecret: env("NS_CONSUMER_SECRET") ?? "", tokenId: env("NS_TOKEN_ID") ?? "", tokenSecret: env("NS_TOKEN_SECRET") ?? "" };
    if (!orgId || Object.values(creds).some((v) => !v)) return errorResponse({ code: "NOT_CONFIGURED", message: "Set NETSUITE_ORG_ID, NS_ACCOUNT_ID, NS_CONSUMER_KEY, NS_CONSUMER_SECRET, NS_TOKEN_ID, NS_TOKEN_SECRET" });
    const host = `https://${creds.account.toLowerCase().replace(/_/g, "-")}.suitetalk.api.netsuite.com`;
    const ns = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
      const url = `${host}${path}`;
      const res = await fetch(url, { method, headers: { Authorization: await netsuiteAuthHeader(method, url, creds), "Content-Type": "application/json", ...extra }, body: body ? JSON.stringify(body) : undefined });
      const text = await res.text();
      if (!res.ok) throw new Error(`NetSuite ${method} ${path} HTTP ${res.status}: ${text.slice(0, 300)}`);
      return text ? JSON.parse(text) : {};
    };
    const suiteql = async (q: string) => {
      const rows: Record<string, string | null>[] = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await ns("POST", `/services/rest/query/v1/suiteql?limit=1000&offset=${offset}`, { q }, { Prefer: "transient" });
        rows.push(...(page.items ?? []));
        if (!page.hasMore) break;
      }
      return rows;
    };

    const dryRun = (await req.json().catch(() => ({}))).dry_run === true;
    const run = dryRun ? null : (await db.from("netsuite_sync_runs").insert({ organization_id: orgId }).select("id").single()).data;
    const errors: Record<string, unknown>[] = [];
    const preview: Record<string, unknown>[] = [];
    let vendors: Record<string, string | null>[] = [];
    for (const q of QUERIES) { try { vendors = await suiteql(q); break; } catch (e) { errors.push({ step: "query", error: errorMessage(e) }); } }

    const { data: existing, error: exErr } = await db.from("suppliers").select("id,netsuite_vendor_id,name,fei_number,country,address,approval_status").eq("organization_id", orgId);
    if (exErr) return errorResponse({ code: "INTERNAL", message: exErr.message });
    const byNs = new Map((existing ?? []).filter((s) => s.netsuite_vendor_id).map((s) => [s.netsuite_vendor_id!, s]));
    let added = 0, updated = 0, pushed = 0;
    for (const v of vendors) {
      const nsId = String(v.id), name = v.companyname || v.entityid || `Vendor ${nsId}`, fei = normalizeFei(v.fei);
      const address = [v.addr1, v.city, v.state].filter(Boolean).join(", ") || null;
      const cur = byNs.get(nsId);
      if (!cur) {
        preview.push({ action: "add", name, fei });
        if (!dryRun) {
          const r = await db.from("suppliers").insert({ organization_id: orgId, netsuite_vendor_id: nsId, name, fei_number: fei, country: v.country, address, source: "netsuite", notes: "Added by NetSuite sync - confirm whether FSVP applies" });
          if (r.error) errors.push({ vendor: name, step: "add", error: r.error.message }); else added++;
        }
        continue;
      }
      const patch: Record<string, unknown> = {};
      if (cur.name !== name) patch.name = name;
      if (v.country && cur.country !== v.country) patch.country = v.country;
      if (address && cur.address !== address) patch.address = address;
      if (fei && cur.fei_number !== fei) patch.fei_number = fei;
      if (Object.keys(patch).length) {
        preview.push({ action: "update", name, changes: patch });
        if (!dryRun) { const r = await db.from("suppliers").update(patch).eq("id", cur.id); if (r.error) errors.push({ vendor: name, error: r.error.message }); else updated++; }
      }
      const want = TO_NETSUITE[mostCautious([cur.approval_status as ApprovalStatus])!];
      if (want && String(v.ns_status ?? "") !== want) {
        preview.push({ action: "push_status", name, to: cur.approval_status });
        if (!dryRun) {
          try { await ns("PATCH", `/services/rest/record/v1/vendor/${nsId}`, { custentity_fsvp_status: { id: want } }); await db.from("suppliers").update({ netsuite_status_synced: cur.approval_status }).eq("id", cur.id); pushed++; }
          catch (e) { errors.push({ vendor: name, step: "push_status", error: errorMessage(e) }); }
        }
      }
    }
    const summary = { dry_run: dryRun, vendors_seen: vendors.length, suppliers_added: added, suppliers_updated: updated, statuses_pushed: pushed, errors };
    if (run) await db.from("netsuite_sync_runs").update({ finished_at: new Date().toISOString(), status: errors.some((e) => e.error) ? "partial" : "succeeded", vendors_seen: vendors.length, suppliers_added: added, suppliers_updated: updated, statuses_pushed: pushed, errors }).eq("id", run.id);
    return json({ data: dryRun ? { ...summary, would_do: preview } : summary });
  } catch (e) {
    console.error(JSON.stringify({ fn: "netsuite-sync", fatal: errorMessage(e) }));
    return errorResponse({ code: "INTERNAL", message: "NetSuite sync failed; see function logs" });
  }
});
