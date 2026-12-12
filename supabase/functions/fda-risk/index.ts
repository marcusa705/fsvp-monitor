// fda-risk (Dec 12): read-only FDA record check for Product discovery.
// POST { feis: [fei, ...] } (up to 100) -> { firms: { "<fei>": { inspections, last_inspection, last_classification,
// refusals, last_refusal, actions, last_action, last_action_type } } }, from FDA's Data Dashboard, by FEI only.
// Inspections are counted once each (FDA lists one inspection on several rows); refusals are refused entry lines;
// actions are compliance actions (warning letters etc.). All three sources must answer in full or the call fails,
// so the app never shows "no findings" from a partial answer. Signed-in staff only. Writes nothing.
// v3: refusals also come from FDA's shipment files (fda_refused_lines, by the manufacturer FEI on each line), merged with
//     FDA's refusal list by shipment ID, so a refusal FDA filed under another firm's FEI is still counted, once.
//     Each FDA request is retried (3 tries) when FDA is slow or busy.
// v5: POST { refusals_for: fei } -> { refusals: [...] }: every refused line for one manufacturer, newest first, with the
//     product, FDA charge code(s), shipment ID and where it comes from (FDA's refusal list under this FEI, the list under
//     another firm's FEI, or only FDA's shipment records).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const DD_USER = Deno.env.get("FDA_DD_USER"), DD_KEY = Deno.env.get("FDA_DD_KEY");
const DD_BASE = "https://api-datadashboard.fda.gov/v1";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Row = Record<string, unknown>;
const pick = (r: Row, k: string) => (r[k] === undefined || r[k] === null || r[k] === "" ? null : String(r[k]));
const day = (v: string | null) => { if (!v) return null; const d = new Date(v); return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10); };

async function ddAll(endpoint: string, feis: number[], filters?: Record<string, unknown>) {
  const all: Row[] = [];
  for (let start = 1; ; start += 5000) {
    let j: { result?: unknown } | null = null, last = "";
    for (let attempt = 0; attempt < 3 && !j; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25000);
      try {
        const res = await fetch(`${DD_BASE}/${endpoint}`, { method: "POST", signal: ctl.signal,
          headers: { "Content-Type": "application/json", "Authorization-User": DD_USER!, "Authorization-Key": DD_KEY! },
          body: JSON.stringify({ start, rows: 5000, sort: "", sortorder: "DESC", filters: filters ?? { FEINumber: feis }, columns: [] }) });
        if (res.ok) j = await res.json(); else last = `HTTP ${res.status}`;
      } catch (e) { last = String(e); } finally { clearTimeout(t); }
    }
    if (!j) throw new Error(`${endpoint} ${last}`);
    if (!Array.isArray(j.result)) throw new Error(`${endpoint} bad answer`);
    const rows = j.result as Row[];
    all.push(...rows);
    // resultcount is the number of rows in this page, not the total: a full page means there may be more.
    if (rows.length < 5000) return all;
    if (start > 50000) throw new Error(`${endpoint} too many rows`);
  }
}

type Risk = { inspections: number; last_inspection: string | null; last_classification: string | null;
  refusals: number; refusals_listed: number; last_refusal: string | null; actions: number; last_action: string | null; last_action_type: string | null };
const rank = (c: string | null) => (/OAI/.test(c ?? "") ? 3 : /VAI/.test(c ?? "") ? 2 : /NAI/.test(c ?? "") ? 1 : 0);

async function riskByFei(feis: number[]) {
  const out: Record<string, Risk> = {};
  for (const f of feis) out[String(f)] = { inspections: 0, last_inspection: null, last_classification: null, refusals: 0, refusals_listed: 0, last_refusal: null, actions: 0, last_action: null, last_action_type: null };
  const [insp, refs, acts] = await Promise.all([ddAll("inspections_classifications", feis), ddAll("import_refusals", feis), ddAll("compliance_actions", feis)]);
  const seen = new Set<string>();
  for (const r of insp) {
    const f = out[String(r.FEINumber)]; if (!f) continue;
    const d = day(pick(r, "InspectionEndDate")), code = pick(r, "ClassificationCode") ?? pick(r, "Classification");
    const id = `${r.FEINumber}|${pick(r, "InspectionID") ?? d}`;
    if (!seen.has(id)) { seen.add(id); f.inspections++; }
    // One inspection can be listed on several rows: for the latest date keep the most serious classification.
    if (d && (!f.last_inspection || d > f.last_inspection)) { f.last_inspection = d; f.last_classification = code; }
    else if (d && d === f.last_inspection && rank(code) > rank(f.last_classification)) f.last_classification = code;
  }
  // Refused lines: FDA's refusal list (by the FEI it was filed under) + shipment files (by the manufacturer FEI on the
  // line), one count per shipment line.
  const fromFiles = [] as { shipment_id: string; fei: number; refused_on: string | null }[];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await db.from("fda_refused_lines").select("shipment_id,fei,refused_on").in("fei", feis).order("shipment_id").range(i, i + 999);
    if (error) throw new Error(`refused lines: ${error.message}`);
    fromFiles.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  // refusals_listed: on FDA's refusal list under this FEI. The rest are refused lines in FDA's shipment records only
  // (FDA files them under another FEI, or leaves them off its public list).
  const lines = new Map<string, Map<string, { d: string | null; listed: boolean }>>();
  const addLine = (fei: unknown, id: string | null, d: string | null, listed: boolean) => {
    if (!out[String(fei)]) return;
    const m = lines.get(String(fei)) ?? new Map<string, { d: string | null; listed: boolean }>();
    const key = id ?? `no-id-${m.size}`;
    const prev = m.get(key);
    m.set(key, { d: prev?.d && (!d || prev.d > d) ? prev.d : d, listed: listed || !!prev?.listed });
    lines.set(String(fei), m);
  };
  for (const r of refs) addLine(r.FEINumber, pick(r, "ShipmentID"), day(pick(r, "RefusalDate")), true);
  for (const r of fromFiles) addLine(r.fei, r.shipment_id, r.refused_on, false);
  for (const [fei, m] of lines) {
    const f = out[fei];
    f.refusals = m.size;
    for (const v of m.values()) {
      if (v.listed) f.refusals_listed++;
      if (v.d && (!f.last_refusal || v.d > f.last_refusal)) f.last_refusal = v.d;
    }
  }
  for (const r of acts) {
    const f = out[String(r.FEINumber)]; if (!f) continue;
    const d = day(pick(r, "ActionTakenDate"));
    f.actions++;
    if (d && (!f.last_action || d > f.last_action)) { f.last_action = d; f.last_action_type = pick(r, "ActionType"); }
  }
  return out;
}

async function refusalsFor(fei: number) {
  const listed = await ddAll("import_refusals", [fei]);
  const { data: files, error } = await db.from("fda_refused_lines").select("shipment_id,refused_on,disposition").eq("fei", fei).limit(5000);
  if (error) throw new Error(`refused lines: ${error.message}`);
  const row = (r: Row, source: string) => ({
    shipment_id: pick(r, "ShipmentID"), date: day(pick(r, "RefusalDate")), product: pick(r, "ProductCodeDescription"),
    product_code: pick(r, "ProductCode"), charges: pick(r, "RefusalCharges"), fda_sampled: pick(r, "FDASampleAnalysis")?.trim() === "Yes",
    filed_under_fei: pick(r, "FEINumber"), filed_under_name: pick(r, "FirmName"), source });
  const out = listed.map((r) => row(r, "list"));
  const have = new Set(out.map((r) => r.shipment_id));
  const missing = (files ?? []).filter((f) => !have.has(f.shipment_id));
  // A refused line FDA filed under another firm: find it on FDA's list by shipment ID.
  const other = new Map<string, Row>();
  for (let i = 0; i < missing.length; i += 100) {
    for (const r of await ddAll("import_refusals", [], { ShipmentID: missing.slice(i, i + 100).map((m) => m.shipment_id) })) other.set(String(r.ShipmentID), r);
  }
  for (const m of missing) {
    const r = other.get(m.shipment_id);
    out.push(r ? row(r, "other_fei") : { shipment_id: m.shipment_id, date: m.refused_on, product: null, product_code: null, charges: null,
      fda_sampled: false, filed_under_fei: null, filed_under_name: null, source: "shipment_record", disposition: m.disposition } as ReturnType<typeof row>);
  }
  return out.sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")) || String(a.shipment_id).localeCompare(String(b.shipment_id)));
}

async function staff(req: Request) {
  const token = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!token) return false;
  const { data } = await db.auth.getUser(token);
  const email = data.user?.email?.toLowerCase();
  if (!email) return false;
  const { data: s } = await db.from("staff").select("email").eq("email", email).eq("active", true).maybeSingle();
  return !!s;
}

const cache = new Map<string, { at: number; out: Record<string, Risk> }>();
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (!(await staff(req))) return json({ error: "unauthorized" }, 401);
  if (!DD_USER || !DD_KEY) return json({ error: "unavailable" }, 503);
  const body = await req.json().catch(() => ({}));
  if (body.refusals_for !== undefined) {
    const fei = Number(body.refusals_for);
    if (!Number.isInteger(fei) || fei <= 0) return json({ error: "bad fei" }, 400);
    try { return json({ refusals: await refusalsFor(fei) }); }
    catch (e) { return json({ error: /429/.test(String(e)) ? "rate_limited" : "unavailable" }, 502); }
  }
  const feis = [...new Set((Array.isArray(body.feis) ? body.feis : []).map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0))].slice(0, 100) as number[];
  if (!feis.length) return json({ firms: {} });
  const key = [...feis].sort((a, b) => a - b).join(",");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return json({ firms: hit.out });
  try {
    const out = await riskByFei(feis);
    cache.set(key, { at: Date.now(), out });
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    return json({ firms: out });
  } catch (e) {
    return json({ error: /429/.test(String(e)) ? "rate_limited" : "unavailable" }, 502);
  }
});
