// import-history-ingest: receives FDA import entry lines from the GitHub Actions job
// (marcusa705/fsvp-monitor, .github/workflows/import-history.yml) and writes them with the
// service role. Callers prove who they are with a GitHub Actions OIDC token, so no shared
// secret is stored anywhere. Writes only to the import-history tables.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ISSUER = "https://token.actions.githubusercontent.com";
const JWKS = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));
const AUDIENCE = "vettly-import-history";
const REPO = "marcusa705/fsvp-monitor";
const WORKFLOW = `${REPO}/.github/workflows/import-history.yml@refs/heads/main`;

async function authorized(req: Request) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: ISSUER, audience: AUDIENCE });
    return payload.repository === REPO && payload.ref === "refs/heads/main" && payload.job_workflow_ref === WORKFLOW;
  } catch { return false; }
}

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const must = <T>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };

async function all<T>(q: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await q().range(from, from + 999)) as T[];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

async function config() {
  const feis = await all<{ supplier_id: string; fei_number: number }>(() => db.from("import_feis").select("supplier_id,fei_number"));
  const sups = await all<{ id: string; name: string; country: string | null }>(() => db.from("suppliers").select("id,name,country").is("archived_at", null));
  const facs = await all<{ supplier_id: string; name: string | null; country: string | null }>(() => db.from("supplier_facilities").select("supplier_id,name,country").is("archived_at", null));
  const sf = await all<{ supplier_id: string; fda_name: string | null; country: string | null }>(() => db.from("supplier_feis").select("supplier_id,fda_name,country"));
  const live = new Set(sups.map((s) => s.id));
  const names = new Map<string, { names: Set<string>; countries: Set<string> }>();
  const add = (id: string, name?: string | null, country?: string | null) => {
    if (!live.has(id)) return;
    const e = names.get(id) ?? { names: new Set(), countries: new Set() };
    if (name) e.names.add(name);
    if (country && /^[A-Z]{2}$/i.test(country)) e.countries.add(country.toUpperCase());
    names.set(id, e);
  };
  for (const s of sups) add(s.id, s.name, s.country);
  for (const f of facs) add(f.supplier_id, f.name, f.country);
  for (const f of sf) add(f.supplier_id, f.fda_name, f.country);
  // Names FDA itself uses for FEIs already on file (learned from stored lines).
  const { data: learned } = await db.rpc("import_known_names");
  for (const r of (learned ?? []) as { supplier_id: string; name: string; country: string | null }[]) add(r.supplier_id, r.name, r.country);
  const files = must(await db.from("ingested_files").select("file_name,etag,size_bytes,status")) as unknown[];
  const cov = await all<{ file_name: string; etag: string; match_key: string }>(() => db.from("import_scan_coverage").select("file_name,etag,match_key"));
  const coverage: Record<string, string[]> = {};
  for (const c of cov) (coverage[`${c.file_name}|${c.etag}`] ??= []).push(c.match_key);
  return {
    feis: feis.filter((f) => live.has(f.supplier_id)),
    names: [...names].map(([supplier_id, e]) => ({ supplier_id, names: [...e.names], countries: [...e.countries] })),
    files, coverage,
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await authorized(req))) return json({ error: "unauthorized" }, 401);
  const b = await req.json().catch(() => ({}));
  try {
    switch (b.op) {
      case "config":
        // Heartbeat: the job checked FDA just now (shown to admins as "last checked FDA").
        await db.from("import_job_heartbeat").upsert({ id: 1, last_check: new Date().toISOString(), runner: b.runner ?? null });
        return json(await config());
      case "file_start":
        must(await db.from("ingested_files").upsert({ file_name: b.file, etag: b.etag, size_bytes: b.size, last_modified: b.last_modified, started_at: new Date().toISOString(), finished_at: null, status: "running", error: null, runner: b.runner ?? null }));
        return json({ ok: true });
      case "lines": {
        const rows = (b.rows ?? []).map((r: Record<string, unknown>) => ({ ...r, updated_at: new Date().toISOString() }));
        for (let i = 0; i < rows.length; i += 500) must(await db.from("import_entry_lines").upsert(rows.slice(i, i + 500), { onConflict: "shipment_id" }));
        return json({ ok: true, n: rows.length });
      }
      case "firms": {
        const n = must(await db.rpc("upsert_fda_firms", { p_month: String(b.month ?? ""), p_rows: b.rows ?? [] }));
        return json({ ok: true, n });
      }
      case "products": {
        const n = must(await db.rpc("upsert_fda_firm_products", { p_month: String(b.month ?? ""), p_rows: b.rows ?? [] }));
        return json({ ok: true, n });
      }
      case "refused": {
        const n = must(await db.rpc("replace_fda_refused_lines", { p_month: String(b.month ?? ""), p_rows: b.rows ?? [] }));
        return json({ ok: true, n });
      }
      case "file_done": {
        must(await db.from("ingested_files").update({ status: "done", finished_at: new Date().toISOString(), rows_scanned: b.rows_scanned, rows_kept: b.rows_kept, seconds: b.seconds, error: null }).eq("file_name", b.file));
        const keys: string[] = b.keys ?? [];
        for (let i = 0; i < keys.length; i += 1000) must(await db.from("import_scan_coverage").upsert(keys.slice(i, i + 1000).map((k) => ({ file_name: b.file, etag: b.etag, match_key: k })), { onConflict: "file_name,etag,match_key", ignoreDuplicates: true }));
        must(await db.rpc("refresh_import_fei_candidates"));
        return json({ ok: true });
      }
      case "file_error":
        must(await db.from("ingested_files").update({ status: "error", error: String(b.error).slice(0, 2000), finished_at: new Date().toISOString() }).eq("file_name", b.file));
        return json({ ok: true });
      default: return json({ error: "unknown op" }, 400);
    }
  } catch (e) { return json({ error: String(e) }, 500); }
});
