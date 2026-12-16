// FSVP supplier monitor: pulls FDA data for each foreign supplier by FEI,
// stores new events, and raises alerts. Runs daily via pg_cron, or on demand
// from the dashboard by a signed-in staff member.
// v4: on-demand runs require an active user on the staff allowlist.
// v6: a supplier that sells to several companies has one record per company; FDA is asked once per firm and the
//     result is stored on each company's record (each record keeps its own alerts).
// v8: also checks the manufacturer FEIs recorded on a trader's items, and suggests FEIs (by name + country) for
//     suppliers without one; suggestions are stored for a person to confirm, never applied automatically.
// v9: read-only { search: "text", country?: "PT" } mode for the app's supplier type-ahead.
// v10: search results also carry full_address; an FEI number typed in looks the firm up by FEI.
// v11: the check also covers each supplier's facilities (supplier_facilities.fei_number), like manufacturer FEIs.
// v12: facilities come from FDA automatically ({ sync_facilities: true, supplier_id? }).
// v13: FDA's Data Dashboard can be slow: searches wait up to 10 s per source (40 s for the facility sync).
// v14: read-only { probe: "endpoint", filters } mode for diagnosing FDA Data Dashboard data.
// v15: FDA files import refusals (and some compliance actions) under the firm named on the shipment, often with a
//      different FEI than the inspected plant. The check now also searches refusals and compliance actions by company
//      name + country (every distinctive word must match; flagged "confirm match"), the type-ahead finds firms that only
//      have refusals, and FEI suggestions include them.
// v16: two-letter name words count when matching by name ("KJ World" no longer matches every "World" firm).
// v20 (Dec 10): inspection counts are distinct inspections. FDA lists one inspection on several rows (one per project
//      area), so counting rows showed e.g. "3 inspections" for a plant FDA inspected twice.
// v22 (Dec 10 accuracy audit, merged with v20):
//   - Recalls are matched only when the supplier has a country and the recalling firm is in that same country, and the
//     names agree by the same rule as facilities (same first word, every supplier word present, at most one extra word).
//     Before, "KJ World Foods" (no country) picked up every US recall by a firm with "World" in its name.
//   - Refusals / compliance actions found by name use that same rule ("Amazon Andes Export" is not "Andes Alimentos").
//     A firm name's "% ..." / "C/O ..." (care-of address) part is ignored.
//   - A name match whose FDA FEI is already on file for the supplier (its FEI, a facility, or a recorded FEI) is
//     stored as confirmed, not "confirm match".
//   - FDA records older than 3 years never raise an alert (they stay on the scorecard as history), on every run, not
//     only the first one.
//   - An unconfirmed name match no longer moves an approved supplier to Watch.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const DD_USER = Deno.env.get("FDA_DD_USER");
const DD_KEY = Deno.env.get("FDA_DD_KEY");
const DD_BASE = "https://api-datadashboard.fda.gov/v1";
const OPENFDA = "https://api.fda.gov/food/enforcement.json";

const db = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } });

type Severity = "info" | "warning" | "critical";
type Supplier = {
  id: string; name: string; fei_number: number | null; country: string | null;
  fsvp_status: string; last_checked_at: string | null; fei_candidates_at?: string | null;
};
type Ev = {
  source: string; external_id: string; event_date: string | null;
  classification: string | null; summary: string; details: Record<string, unknown>;
  url: string | null; needs_match_review?: boolean; severity: Severity; title: string;
};

const pick = (row: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) if (row[k] !== undefined && row[k] !== null && row[k] !== "") return String(row[k]);
  return null;
};
const firstDate = (row: Record<string, unknown>, prefer: string[]) => {
  const v = pick(row, prefer) ?? Object.entries(row).find(([k, v]) => /date/i.test(k) && v)?.[1];
  if (!v) return null;
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};
const hash = async (o: unknown) => {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(JSON.stringify(o)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
};
const profileUrl = (fei: number) => `https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=${fei}`;

async function ddQuery(endpoint: string, fei: number) {
  const res = await fetch(`${DD_BASE}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization-User": DD_USER!, "Authorization-Key": DD_KEY! },
    body: JSON.stringify({ start: 1, rows: 5000, sort: "", sortorder: "DESC", filters: { FEINumber: [fei] }, columns: [] }),
  });
  if (!res.ok) throw new Error(`${endpoint} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  return (j.result ?? j.results ?? j.data ?? []) as Record<string, unknown>[];
}

async function fromDataDashboard(s: Supplier, feiArg?: number): Promise<Ev[]> {
  const fei = feiArg ?? s.fei_number;
  if (!DD_USER || !DD_KEY || !fei) return [];
  const out: Ev[] = [];

  // FDA returns one row per project area, all with the same InspectionID. Keep the most serious classification for each
  // inspection; otherwise whichever row came first (say NAI) is stored and a later OAI row is dropped as a duplicate.
  const RANK: Record<Severity, number> = { critical: 3, warning: 2, info: 1 };
  const worst = new Map<string, { r: Record<string, unknown>; cls: string | null; sev: Severity }>();
  for (const r of await ddQuery("inspections_classifications", fei)) {
    const cls = pick(r, ["Classification", "ClassificationCode"]);
    const sev: Severity = /OAI|Official/i.test(cls ?? "") ? "critical" : /VAI|Voluntary/i.test(cls ?? "") ? "warning" : "info";
    const id = pick(r, ["InspectionID"]) ?? await hash(r);
    const cur = worst.get(id);
    if (!cur || RANK[sev] > RANK[cur.sev]) worst.set(id, { r, cls, sev });
  }
  for (const [id, { r, cls, sev }] of worst) {
    out.push({
      source: "inspection", external_id: id, event_date: firstDate(r, ["InspectionEndDate"]),
      classification: cls, summary: [pick(r, ["ProjectArea"]), pick(r, ["ProductType"])].filter(Boolean).join(" - "),
      details: r, url: pick(r, ["FirmProfile"]) ?? profileUrl(fei), severity: sev,
      title: `FDA inspection classified ${cls ?? "?"}`,
    });
  }
  for (const r of await ddQuery("inspections_citations", fei)) {
    const id = `${pick(r, ["InspectionID"]) ?? ""}-${pick(r, ["ActCFRNumber", "CitationID"]) ?? await hash(r)}`;
    out.push({
      source: "citation", external_id: id, event_date: firstDate(r, ["InspectionEndDate"]),
      classification: pick(r, ["ActCFRNumber"]), summary: pick(r, ["ShortDescription", "LongDescription"]) ?? "483 citation",
      details: r, url: profileUrl(fei), severity: "warning", title: "Form FDA 483 citation",
    });
  }
  for (const r of await ddQuery("compliance_actions", fei)) {
    const type = pick(r, ["ActionType"]) ?? "Compliance action";
    out.push({
      source: /warning/i.test(type) ? "warning_letter" : "compliance_action",
      external_id: pick(r, ["CaseInjunctionID", "ActionID"]) ?? await hash(r),
      event_date: firstDate(r, ["ActionTakenDate"]), classification: type,
      summary: pick(r, ["ProductType", "CenterDescription"]) ?? type, details: r,
      url: pick(r, ["FirmProfile"]) ?? profileUrl(fei), severity: "critical", title: `FDA ${type}`,
    });
  }
  for (const r of await ddQuery("import_refusals", fei)) out.push(refusalEv(r, String(fei), false));
  return out;
}

async function ddByName(endpoint: string, field: string, s: { name: string; country: string | null }, rows = 500) {
  if (!DD_USER || !DD_KEY || !s.country) return [];
  const want = norm(s.name.replace(/\(.*?\)/g, " ")).split(/\s+/).filter(Boolean);
  const words = want.filter((w) => w.length >= 2 && !GENERIC.test(w));
  const key = words.length ? words.reduce((a, b) => (b.length > a.length ? b : a)) : want.join(" ");
  if (!key) return [];
  const res = await fetchWithTimeout(`${DD_BASE}/${endpoint}`, {
    method: "POST", headers: { "Content-Type": "application/json", "Authorization-User": DD_USER, "Authorization-Key": DD_KEY },
    body: JSON.stringify({ start: 1, rows, sort: "", sortorder: "DESC", filters: { [field]: [key], CountryCode: [s.country] }, columns: [] }),
  }, 40000);
  if (!res.ok) throw new Error(`${endpoint} by name HTTP ${res.status}`);
  const out = ((await res.json()).result ?? []) as Record<string, unknown>[];
  return out.filter((r) => nameMatches(s.name, String(r[field] ?? "")));
}
const refusalEv = (r: Record<string, unknown>, fei: string | null, review: boolean): Ev => ({
  source: "import_refusal",
  external_id: pick(r, ["ShipmentID", "EntryLineNumber", "ShipmentLineID"]) ?? `${pick(r, ["RefusalDate"])}-${pick(r, ["ProductCode"])}-${pick(r, ["FEINumber"])}`,
  event_date: firstDate(r, ["RefusalDate"]), classification: pick(r, ["RefusalCharges"]) ? `Charges ${pick(r, ["RefusalCharges"])}` : null,
  summary: [pick(r, ["FirmName"]) && review ? `${pick(r, ["FirmName"])} (FEI ${pick(r, ["FEINumber"])})` : null, pick(r, ["ProductCodeDescription", "ProductCode"]), pick(r, ["FDASampleAnalysis"])?.trim() === "Yes" ? "FDA sampled" : null].filter(Boolean).join(" - "),
  details: r, url: pick(r, ["FirmProfile"]) ?? (fei ? `https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=${fei}` : null),
  needs_match_review: review, severity: "critical", title: review ? "FDA import refusal (matched by name - confirm)" : "FDA import refusal",
});
async function fromNameMatches(s: Supplier): Promise<Ev[]> {
  const out: Ev[] = [];
  for (const r of await ddByName("import_refusals", "FirmName", s)) {
    const same = s.fei_number && String(r.FEINumber) === String(s.fei_number);
    out.push(refusalEv(r, pick(r, ["FEINumber"]), !same));
  }
  for (const r of await ddByName("compliance_actions", "LegalName", s)) {
    if (s.fei_number && String(r.FEINumber) === String(s.fei_number)) continue;
    const type = pick(r, ["ActionType"]) ?? "Compliance action";
    out.push({ source: /warning/i.test(type) ? "warning_letter" : "compliance_action", external_id: pick(r, ["CaseInjunctionID", "ActionID"]) ?? await hash(r),
      event_date: firstDate(r, ["ActionTakenDate"]), classification: type, summary: `${pick(r, ["LegalName"])} (FEI ${pick(r, ["FEINumber"])}) - ${pick(r, ["ProductType"]) ?? type}`,
      details: r, url: pick(r, ["FirmProfile"]), needs_match_review: true, severity: "critical", title: `FDA ${type} (matched by name - confirm)` });
  }
  return out;
}

const GENERIC = /^(LTD|LTDA|INC|LLC|SA|S|A|CO|CORP|COMPANY|LIMITED|LDA|PVT|PRIVATE|GROUP|EXPORT|EXPORTS|IMPORT|TRADING|INTERNATIONAL|FOOD|FOODS|ALIMENTOS|ALIMENTARES|PRODUTOS|INDUSTRIA|COMERCIO|AGRICOLA|THE|AND|DE|DA|DO|DOS|FILHOS)$/i;
const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9 ]/g, " ");
async function fromOpenFdaRecalls(s: Supplier): Promise<Ev[]> {
  // A recall can only be matched by name. Without the supplier's country there is no way to tell it apart from the
  // many US firms with similar names, so nothing is matched.
  if (!s.country) return [];
  const words = norm(s.name.replace(/\(.*?\)/g, " ")).split(/\s+/).filter((w) => w.length >= 2 && !GENERIC.test(w));
  if (!words.length) return [];
  const key = words.reduce((a, b) => (b.length > a.length ? b : a));
  const cname = countryName(s.country);
  const q = `recalling_firm:"${key}"+AND+country:"${cname}"`;
  const res = await fetch(`${OPENFDA}?search=${encodeURIComponent(q).replace(/%2B/g, "+")}&limit=100`);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`openFDA HTTP ${res.status}`);
  const j = await res.json();
  const sameCountry = (c: string | undefined) => norm(c ?? "").replace(/\s+/g, " ").trim().startsWith(norm(cname).replace(/\s+/g, " ").trim());
  const results = ((j.results ?? []) as Record<string, string>[]).filter((r) => sameCountry(r.country) && nameMatches(s.name, r.recalling_firm ?? ""));
  return results.map((r) => ({
    source: "recall", external_id: r.recall_number,
    event_date: r.recall_initiation_date ? `${r.recall_initiation_date.slice(0, 4)}-${r.recall_initiation_date.slice(4, 6)}-${r.recall_initiation_date.slice(6, 8)}` : null,
    classification: r.classification, summary: `${r.recalling_firm}: ${(r.product_description ?? "").slice(0, 200)} - ${(r.reason_for_recall ?? "").slice(0, 200)}`,
    details: r, url: `https://www.accessdata.fda.gov/scripts/ires/index.cfm`, needs_match_review: true,
    severity: r.classification === "Class I" ? "critical" : r.classification === "Class II" ? "warning" : "info",
    title: `${r.classification ?? ""} recall - confirm firm match`,
  }));
}
const COUNTRIES: Record<string, string> = {
  BR: "Brazil", CA: "Canada", CN: "China", CR: "Costa Rica", DO: "Dominican Republic", EG: "Egypt", HK: "Hong Kong",
  IN: "India", LK: "Sri Lanka", MA: "Morocco", NL: "Netherlands", PE: "Peru", PK: "Pakistan", PT: "Portugal",
  SG: "Singapore", TH: "Thailand", AE: "United Arab Emirates",
};
const countryName = (c: string) => COUNTRIES[c] ?? c;

async function feiCandidates(s: Supplier) {
  if (!DD_USER || !DD_KEY || s.fei_number || !s.country) return null;
  const words = norm(s.name.replace(/\(.*?\)/g, " ")).split(/\s+/).filter((w) => w.length >= 2 && !GENERIC.test(w));
  const key = words.length ? words.reduce((a, b) => (b.length > a.length ? b : a)) : norm(s.name).replace(/\s+/g, " ").trim();
  if (!key) return [];
  const res = await fetch(`${DD_BASE}/inspections_classifications`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization-User": DD_USER, "Authorization-Key": DD_KEY },
    body: JSON.stringify({ start: 1, rows: 500, sort: "", sortorder: "DESC", filters: { LegalName: [key], CountryCode: [s.country] }, columns: [] }),
  });
  if (!res.ok) throw new Error(`fei search HTTP ${res.status}`);
  const rows = ((await res.json()).result ?? []) as Record<string, unknown>[];
  const by = new Map<string, { fei: string; name: string; address: string; inspections: number; refusals?: number }>();
  const seenInsp = new Set<string>();
  for (const r of rows) {
    const name = String(r.LegalName ?? ""), fei = String(r.FEINumber ?? "");
    if (!fei || !(words.length ? words.every((w) => ` ${norm(name)} `.includes(` ${w} `)) : norm(name).replace(/\s+/g, " ").trim() === key)) continue;
    const cur = by.get(fei) ?? { fei, name, address: [r.AddressLine1, r.City].filter(Boolean).join(", "), inspections: 0 };
    const iid = `${fei}|${pick(r, ["InspectionID"]) ?? firstDate(r, ["InspectionEndDate"]) ?? JSON.stringify(r)}`;
    if (!seenInsp.has(iid)) { seenInsp.add(iid); cur.inspections++; }
    by.set(fei, cur);
  }
  try {
    for (const r of await ddByName("import_refusals", "FirmName", s)) {
      const fei = String(r.FEINumber ?? ""); if (!fei) continue;
      const cur = by.get(fei) ?? { fei, name: String(r.FirmName ?? ""), address: [r.AddressLine1, r.AddressLine2, r.City].filter(Boolean).join(", "), inspections: 0, refusals: 0 };
      cur.refusals = (cur.refusals ?? 0) + 1; by.set(fei, cur);
    }
  } catch { /* refusals are extra */ }
  return [...by.values()].sort((a, b) => (b.inspections + (b.refusals ?? 0)) - (a.inspections + (a.refusals ?? 0))).slice(0, 5);
}

type Firm = {
  name: string; fei: string | null; city: string | null; country: string | null; address: string | null; full_address: string | null;
  inspections: number; last_inspection: string | null; last_classification: string | null;
  recalls: number; last_recall: string | null; worst_recall: string | null; refusals?: number; last_refusal?: string | null;
};
const SEARCH_TTL = 10 * 60 * 1000;
const searchCache = new Map<string, { at: number; out: { firms: Firm[]; notes: string[] } }>();
async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 6000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}
const why = (e: unknown) => (e instanceof DOMException && e.name === "AbortError" ? "timeout" : String(e).includes("429") ? "rate_limited" : "unavailable");
const isoDate = (d?: string) => (d && d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d ?? null);
const lines = (...parts: (string | null | undefined)[][]) => parts.map((p) => p.filter(Boolean).join(p.length > 1 ? ", " : "")).filter(Boolean).join("\n") || null;
const worse = (a: string | null, b: string | null) => (!a ? b : !b ? a : a.localeCompare(b) <= 0 ? a : b);

async function searchFirms(text: string, country: string | null, waitMs = 10000) {
  const digits = text.replace(/\D/g, "");
  const feiSearch = /^[\d\s-]+$/.test(text.trim()) && digits.length >= 6;
  const words = norm(text).split(/\s+/).filter((w) => w.length >= 2);
  const partial = !/\s$/.test(text) ? words[words.length - 1] : null;
  const whole = words.filter((w, i) => !(partial && i === words.length - 1));
  const pickKey = (ws: string[]) => ws.filter((w) => w.length >= 3 && !GENERIC.test(w)).sort((a, b) => b.length - a.length)[0] ?? ws.filter((w) => w.length >= 3).sort((a, b) => b.length - a.length)[0];
  const key = pickKey(whole) ?? (partial && partial.length >= 3 ? partial : undefined);
  if (!feiSearch && !key) return { firms: [], notes: [] };
  const ck = `${feiSearch ? "fei:" + digits : words.join(" ") + (partial ? "*" : "")}|${country ?? ""}`;
  const hit = searchCache.get(ck);
  if (hit && Date.now() - hit.at < SEARCH_TTL) return { ...hit.out, cached: true };
  const notes: string[] = [];
  const firms = new Map<string, Firm>();
  const match = (name: string) => feiSearch || words.every((w) => ` ${norm(name)} `.includes(` ${w}`));
  const blank = (name: string, fei: string | null, city: string | null, ctry: string | null, address: string | null, full_address: string | null = null): Firm =>
    ({ name, fei, city, country: ctry, address, full_address, inspections: 0, last_inspection: null, last_classification: null, recalls: 0, last_recall: null, worst_recall: null });

  const dd = (async () => {
    if (!DD_USER || !DD_KEY) { notes.push("inspections_not_configured"); return; }
    try {
      const res = await fetchWithTimeout(`${DD_BASE}/inspections_classifications`, {
        method: "POST", headers: { "Content-Type": "application/json", "Authorization-User": DD_USER, "Authorization-Key": DD_KEY },
        body: JSON.stringify({ start: 1, rows: 500, sort: "", sortorder: "DESC", filters: feiSearch ? { FEINumber: [Number(digits)] } : { LegalName: [key], ...(country ? { CountryCode: [country] } : {}) }, columns: [] }),
      }, waitMs);
      if (res.status === 429) { notes.push("inspections_rate_limited"); return; }
      if (!res.ok) { notes.push("inspections_unavailable"); return; }
      const seenInsp = new Set<string>();
      for (const r of ((await res.json()).result ?? []) as Record<string, unknown>[]) {
        const name = String(r.LegalName ?? ""), fei = r.FEINumber ? String(r.FEINumber) : null;
        if (!fei || !match(name)) continue;
        const f = firms.get(`fei:${fei}`) ?? blank(name, fei, pick(r, ["City"]), pick(r, ["CountryCode", "CountryName"]), [pick(r, ["AddressLine1"]), pick(r, ["City"])].filter(Boolean).join(", ") || null,
          lines([pick(r, ["AddressLine1", "Address1"])], [pick(r, ["AddressLine2", "Address2"])], [pick(r, ["City"]), [pick(r, ["StateCode", "State", "ProvinceState", "Province"]), pick(r, ["ZipCode", "PostalCode", "Zip"])].filter(Boolean).join(" ")], [pick(r, ["CountryName", "CountryCode"])]));
        const d = firstDate(r, ["InspectionEndDate"]);
        const iid = `${fei}|${pick(r, ["InspectionID"]) ?? d ?? JSON.stringify(r)}`;
        if (!seenInsp.has(iid)) { seenInsp.add(iid); f.inspections++; }
        if (d && (!f.last_inspection || d > f.last_inspection)) { f.last_inspection = d; f.last_classification = pick(r, ["Classification", "ClassificationCode"]); }
        firms.set(`fei:${fei}`, f);
      }
    } catch (e) { notes.push(`inspections_${why(e)}`); }
  })();
  const rc = (async () => {
    if (feiSearch) return;
    try {
      const terms = [...whole.filter((w) => w.length >= 2).slice(0, 4).map((w) => `recalling_firm:"${w}"`), ...(partial && partial.length >= 2 ? [`recalling_firm:${partial}*`] : [])];
      const q = terms.join("+AND+") + (country ? `+AND+country:"${countryName(country)}"` : "");
      const res = await fetchWithTimeout(`${OPENFDA}?search=${encodeURIComponent(q).replace(/%2B/g, "+")}&limit=500`, {}, waitMs);
      if (res.status === 404) return;
      if (res.status === 429) { notes.push("recalls_rate_limited"); return; }
      if (!res.ok) { notes.push("recalls_unavailable"); return; }
      for (const r of ((await res.json()).results ?? []) as Record<string, string>[]) {
        if (!match(r.recalling_firm ?? "")) continue;
        const k = `rc:${norm(r.recalling_firm)}|${norm(r.city ?? "")}|${norm(r.country ?? "")}`;
        const f = firms.get(k) ?? blank(r.recalling_firm, null, r.city ?? null, r.country ?? null, [r.address_1, r.city, r.country].filter(Boolean).join(", ") || null,
          lines([r.address_1], [r.address_2], [r.city, [r.state, r.postal_code].filter(Boolean).join(" ")], [r.country]));
        f.recalls++;
        const d = isoDate(r.recall_initiation_date);
        if (d && (!f.last_recall || d > f.last_recall)) f.last_recall = d;
        f.worst_recall = worse(f.worst_recall, r.classification ?? null);
        firms.set(k, f);
      }
    } catch (e) { notes.push(`recalls_${why(e)}`); }
  })();
  const ir = (async () => {
    if (!DD_USER || !DD_KEY) return;
    try {
      const res = await fetchWithTimeout(`${DD_BASE}/import_refusals`, {
        method: "POST", headers: { "Content-Type": "application/json", "Authorization-User": DD_USER, "Authorization-Key": DD_KEY },
        body: JSON.stringify({ start: 1, rows: 500, sort: "", sortorder: "DESC", filters: feiSearch ? { FEINumber: [Number(digits)] } : { FirmName: [key], ...(country ? { CountryCode: [country] } : {}) }, columns: [] }),
      }, waitMs);
      if (!res.ok) { notes.push(res.status === 429 ? "refusals_rate_limited" : "refusals_unavailable"); return; }
      for (const r of ((await res.json()).result ?? []) as Record<string, unknown>[]) {
        const name = String(r.FirmName ?? ""), fei = r.FEINumber ? String(r.FEINumber) : null;
        if (!fei || !match(name)) continue;
        const f = firms.get(`fei:${fei}`) ?? blank(name, fei, pick(r, ["City"]), pick(r, ["CountryCode", "CountryName"]), [pick(r, ["AddressLine1"]), pick(r, ["City"])].filter(Boolean).join(", ") || null,
          lines([pick(r, ["AddressLine1"])], [pick(r, ["AddressLine2"])], [pick(r, ["City"]), [pick(r, ["State"]), pick(r, ["ZipCode"])].filter(Boolean).join(" ")], [pick(r, ["CountryName", "CountryCode"])]));
        f.refusals = (f.refusals ?? 0) + 1;
        const d = firstDate(r, ["RefusalDate"]);
        if (d && (!f.last_refusal || d > f.last_refusal)) f.last_refusal = d;
        firms.set(`fei:${fei}`, f);
      }
    } catch (e) { notes.push(`refusals_${why(e)}`); }
  })();
  await Promise.all([dd, rc, ir]);

  for (const [k, f] of firms) {
    if (!k.startsWith("rc:")) continue;
    const twin = [...firms.values()].find((x) => x.fei && norm(x.name).trim() === norm(f.name).trim());
    if (twin) { twin.recalls += f.recalls; twin.last_recall = [twin.last_recall, f.last_recall].filter(Boolean).sort().pop() ?? null; twin.worst_recall = worse(twin.worst_recall, f.worst_recall); firms.delete(k); }
  }
  const typed = words.join(" ");
  const fit = (f: Firm) => (norm(f.name).replace(/\s+/g, " ").trim().startsWith(typed) ? 2 : whole.every((w) => ` ${norm(f.name)} `.includes(` ${w} `)) ? 1 : 0);
  const out = { firms: [...firms.values()].sort((a, b) => fit(b) - fit(a) || (b.inspections + b.recalls + (b.refusals ?? 0)) - (a.inspections + a.recalls + (a.refusals ?? 0))).slice(0, 25), notes };
  if (!notes.some((n) => /timeout|rate_limited|unavailable/.test(n))) searchCache.set(ck, { at: Date.now(), out });
  if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value!);
  return out;
}

const NAME_NOISE = /^(LTD|LTDA|INC|LLC|SA|SAC|SARL|SRL|SPA|AG|GMBH|BV|NV|CV|PLC|PTE|PVT|PRIVATE|PUBLIC|CO|CORP|CORPORATION|COMPANY|LIMITED|LDA|GROUP|THE|AND|DE|DA|DO|DOS|DAS|DEL|LA|LAS|LOS|EL|LE|ET|E|Y|OF|FILHOS|KONINKLIJKE|COMERCIO|PRODUTOS|ALIMENTARES|INDUSTRIA|INDUSTRIAL)$/;
const sigWords = (name: string) => norm(name.replace(/\(.*?\)/g, " ")).split(/\s+/).filter((w) => w.length > 1 && !NAME_NOISE.test(w));
// Same company by name (used for every match by name): same first distinctive word, every distinctive word of the
// supplier's name present in FDA's name, and at most one extra word. A care-of address ("% Super Tyre Building",
// "C/O ...") in FDA's firm name is ignored.
function nameMatches(supplierName: string, fdaName: string) {
  const a = sigWords(supplierName), b = sigWords(fdaName.replace(/\s(%|C\/O)\s.*$/i, " "));
  if (!a.length || !b.length || a[0] !== b[0]) return false;
  return a.every((w) => b.includes(w)) && b.filter((w) => !a.includes(w)).length <= 1;
}
function sameFirm(s: { name: string; country: string | null; fei_number: number | null }, f: Firm) {
  if (f.fei && s.fei_number && String(s.fei_number) === String(f.fei)) return true;
  if (!f.fei || !s.country || !f.country) return false;
  const fc = /^[A-Z]{2}$/i.test(f.country) ? f.country.toUpperCase() : Object.entries(COUNTRIES).find(([, n]) => n.toUpperCase() === f.country!.toUpperCase())?.[0];
  if (fc !== s.country) return false;
  return nameMatches(s.name, f.name);
}
async function syncFacilities(s: Supplier & { company_id?: string }) {
  const res = await searchFirms(s.name.replace(/\(.*?\)/g, " ") + " ", s.country, 40000);
  if (res.notes.some((n) => /timeout|rate_limited|unavailable/.test(n))) throw new Error(`FDA search incomplete: ${res.notes.join(", ")}`);
  const extra = s.fei_number ? (await searchFirms(String(s.fei_number), null, 40000)).firms : [];
  const firms = [...res.firms, ...extra].filter((f, i, all) => f.fei && sameFirm(s, f) && all.findIndex((x) => x.fei === f.fei) === i);
  if (!firms.length) return 0;
  const { data: have } = await db.from("supplier_facilities").select("fei_number").eq("supplier_id", s.id);
  const known = new Set((have ?? []).map((r) => String(r.fei_number)));
  const rows = firms.filter((f) => !known.has(String(f.fei))).map((f) => ({
    supplier_id: s.id, name: f.name, city: f.city, address: f.full_address ?? f.address,
    country: /^[A-Z]{2}$/i.test(f.country ?? "") ? f.country!.toUpperCase() : s.country,
    fei_number: Number(f.fei), fda_locked: true, created_by: "FDA records (automatic)",
    fda_source: `Added automatically from FDA records (FEI ${f.fei}, ${new Date().toISOString().slice(0, 10)})`,
  }));
  if (!rows.length) return 0;
  const { error } = await db.from("supplier_facilities").insert(rows);
  if (error) throw new Error(error.message);
  return rows.length;
}

async function authorized(req: Request) {
  const secret = req.headers.get("x-cron-secret");
  if (secret) {
    const { data } = await db.rpc("check_cron_secret", { s: secret });
    return data === true;
  }
  const token = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return false;
  const { data } = await db.auth.getUser(token);
  const email = data.user?.email?.toLowerCase();
  if (!email) return false;
  const { data: staff } = await db.from("staff").select("email").eq("email", email).eq("active", true).maybeSingle();
  return !!staff;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (!(await authorized(req))) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => ({}));
  if (typeof body.probe === "string" && /^[a-z_]+$/.test(body.probe)) {
    const filters = body.filters && typeof body.filters === "object" ? body.filters : {};
    const res = await fetch(`${DD_BASE}/${body.probe}`, { method: "POST", headers: { "Content-Type": "application/json", "Authorization-User": DD_USER!, "Authorization-Key": DD_KEY! },
      body: JSON.stringify({ start: 1, rows: Math.min(Number(body.rows) || 3, 25), sort: "", sortorder: "DESC", filters, columns: [] }) });
    const text = await res.text();
    return json({ status: res.status, body: text.slice(0, 60000) });
  }
  if (typeof body.search === "string") {
    const text = body.search.slice(0, 120), country = typeof body.country === "string" && /^[A-Z]{2}$/i.test(body.country) ? body.country.toUpperCase() : null;
    return json(await searchFirms(text, country));
  }
  if (body.sync_facilities) {
    let sq = db.from("suppliers").select("id,name,fei_number,country,fsvp_status,last_checked_at,company_id").neq("fsvp_status", "not_required").is("archived_at", null);
    if (body.supplier_id) sq = sq.eq("id", body.supplier_id);
    const { data: list, error: e1 } = await sq;
    if (e1) return json({ error: e1.message }, 500);
    let added = 0; const errs: Record<string, unknown>[] = [];
    for (const s of list as Supplier[]) { try { added += await syncFacilities(s); } catch (e) { errs.push({ supplier: s.name, error: String(e) }); } }
    return json({ suppliers: list!.length, facilities_added: added, errors: errs });
  }
  let q = db.from("suppliers").select("id,name,fei_number,country,fsvp_status,last_checked_at,fei_candidates_at").neq("fsvp_status", "not_required");
  // The daily run skips archived suppliers (like the facility sync and the import-history job); a named one is still checked.
  if (body.supplier_id) q = q.eq("id", body.supplier_id);
  else q = q.is("archived_at", null);
  const { data: suppliers, error } = await q;
  if (error) return json({ error: error.message }, 500);

  const { data: links } = await db.from("supplier_foods").select("supplier_id,manufacturer_fei").not("manufacturer_fei", "is", null).neq("link_status", "archived");
  const mfgFeis = new Map<string, number[]>();
  for (const l of links ?? []) mfgFeis.set(l.supplier_id, [...(mfgFeis.get(l.supplier_id) ?? []), Number(l.manufacturer_fei)]);
  const { data: facs } = await db.from("supplier_facilities").select("supplier_id,fei_number").not("fei_number", "is", null).is("archived_at", null);
  for (const f of facs ?? []) mfgFeis.set(f.supplier_id, [...(mfgFeis.get(f.supplier_id) ?? []), Number(f.fei_number)]);
  // Every FEI on file per supplier (its own, facilities, items' manufacturers, recorded FEIs): a name match carrying one
  // of these FEIs is this supplier for certain.
  const onFile = new Map<string, Set<string>>();
  const addFei = (sid: string, fei: unknown) => { if (fei) { if (!onFile.has(sid)) onFile.set(sid, new Set()); onFile.get(sid)!.add(String(fei)); } };
  for (const [sid, list] of mfgFeis) for (const f of list) addFei(sid, f);
  const { data: recorded } = await db.from("supplier_feis").select("supplier_id,fei_number").not("fei_number", "is", null);
  for (const r of recorded ?? []) addFei(r.supplier_id, r.fei_number);
  const { data: run } = await db.from("monitor_runs").insert({}).select().single();
  const errors: Record<string, unknown>[] = [];
  let newEvents = 0;

  const cache = new Map<string, Promise<Ev[]>>();
  const lookup = (label: string, fn: (s: Supplier) => Promise<Ev[]>, s: Supplier) => {
    const key = label === "data_dashboard" ? `dd|${s.fei_number ?? "none:" + s.id}` : `${label}|${norm(s.name)}|${s.country ?? ""}|${s.fei_number ?? ""}`;
    if (!cache.has(key)) cache.set(key, fn(s));
    return cache.get(key)!;
  };
  for (const s of suppliers as Supplier[]) {
    const evs: Ev[] = [];
    for (const [label, fn] of [["data_dashboard", fromDataDashboard], ["openfda_recalls", fromOpenFdaRecalls], ["name_matches", fromNameMatches]] as const) {
      try { evs.push(...(await lookup(label, fn, s)).map((e) => ({ ...e }))); } catch (e) { errors.push({ supplier: s.name, source: label, error: String(e) }); }
    }
    for (const mf of new Set(mfgFeis.get(s.id) ?? [])) {
      if (mf === s.fei_number) continue;
      const key = `dd|${mf}`;
      if (!cache.has(key)) cache.set(key, fromDataDashboard(s, mf));
      try { evs.push(...(await cache.get(key)!).map((e) => ({ ...e, summary: `Facility / manufacturer FEI ${mf}: ${e.summary}` }))); } catch (e) { errors.push({ supplier: s.name, source: `manufacturer ${mf}`, error: String(e) }); }
    }
    if (!s.fei_number && (body.refresh_fei || !s.fei_candidates_at || Date.now() - new Date(s.fei_candidates_at).getTime() > 30 * 864e5)) {
      try { const c = await feiCandidates(s); if (c) await db.from("suppliers").update({ fei_candidates: c, fei_candidates_at: new Date().toISOString() }).eq("id", s.id); }
      catch (e) { errors.push({ supplier: s.name, source: "fei_suggestions", note: String(e) }); }
    }
    const mine = new Set(onFile.get(s.id) ?? []);
    if (s.fei_number) mine.add(String(s.fei_number));
    for (const e of evs) {
      const fei = e.details?.FEINumber;
      if (e.needs_match_review && fei && mine.has(String(fei))) {
        e.needs_match_review = false;
        e.title = e.title.replace(" (matched by name - confirm)", "").replace(" - confirm firm match", "");
      }
    }
    const baseline = !s.last_checked_at;
    const threeYearsAgo = new Date(Date.now() - 3 * 365 * 864e5).toISOString().slice(0, 10);

    for (const e of evs) {
      const { severity, title, ...row } = e;
      const { data: ins, error: insErr } = await db.from("fda_events")
        .upsert({ ...row, supplier_id: s.id }, { onConflict: "supplier_id,source,external_id", ignoreDuplicates: true })
        .select("id");
      if (insErr) { errors.push({ supplier: s.name, error: insErr.message }); continue; }
      if (!ins?.length) continue;
      newEvents++;
      const recent = !e.event_date || e.event_date >= threeYearsAgo;
      // Records older than 3 years are history: kept on the scorecard, never raised as a new alert.
      if (!recent || (baseline && severity === "info")) continue;
      // The event row is already saved and the next run won't see it as new, so a failed alert would be lost for good.
      // Retry a few times, then record the failure on this run (shown on Admin > System).
      let alertErr: string | null = null;
      for (let i = 0; i < 3; i++) {
        const { error: aErr } = await db.from("alerts").insert({ supplier_id: s.id, event_id: ins[0].id, severity, title: `${title}${baseline ? " (history)" : ""}` });
        alertErr = aErr?.message ?? null;
        if (!alertErr) break;
        await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
      }
      if (alertErr) errors.push({ supplier: s.name, error: `Alert not saved for FDA event ${ins[0].id}: ${alertErr}` });
      if (severity === "critical" && s.fsvp_status === "approved" && !e.needs_match_review) {
        await db.from("suppliers").update({ fsvp_status: "watch" }).eq("id", s.id);
      }
    }
    await db.from("suppliers").update({ last_checked_at: new Date().toISOString() }).eq("id", s.id);
  }

  if (!DD_USER || !DD_KEY) errors.push({ note: "FDA Data Dashboard credentials not set; only openFDA recalls were checked" });
  await db.from("monitor_runs").update({
    finished_at: new Date().toISOString(), status: errors.some((e) => e.error) ? "partial" : "ok",
    suppliers_checked: suppliers!.length, new_events: newEvents, errors,
  }).eq("id", run!.id);

  return json({ suppliers_checked: suppliers!.length, new_events: newEvents, errors });
});

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-secret", "Access-Control-Allow-Methods": "POST, GET, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });
