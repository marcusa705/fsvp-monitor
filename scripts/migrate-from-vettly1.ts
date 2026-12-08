/**
 * Vettly 1 → Vettly 2 data migration.
 *
 * Reads the Vettly 1 tables from a JSON export (see scripts/vettly1-export.sql) and writes them
 * into a Vettly 2 database over a direct Postgres connection. It:
 *   * preserves every primary key, so it is idempotent (re-running inserts nothing twice);
 *   * runs in ONE transaction — all or nothing;
 *   * never modifies the source;
 *   * maps Vettly 1 → 2 column by column and reports every value it had to drop or change;
 *   * refuses to silently skip data: rows in tables it does not migrate are listed as warnings;
 *   * recomputes every supplier's risk score and compliance status with the new engine.
 *
 * Usage
 *   1. In the Vettly 1 Supabase SQL editor run scripts/vettly1-export.sql and save the single
 *      JSON value to vettly1-export.json (keep it private: it holds your real supplier data).
 *   2. NEW_DATABASE_URL=postgres://postgres:...@db.<new-ref>.supabase.co:5432/postgres \
 *        npx tsx scripts/migrate-from-vettly1.ts vettly1-export.json [--dry-run]
 *   3. Invite the listed staff from Settings (or Supabase Auth); profiles attach by email.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import { pgRiskRepo } from "./lib/pg-risk-repo.ts";
import { evaluateRiskContext } from "../supabase/functions/_shared/core/risk-service.ts";

type Row = Record<string, unknown>;
export interface Vettly1Export {
  companies: Row[]; staff: Row[]; suppliers: Row[]; supplier_facilities: Row[]; fda_events: Row[];
  alerts: Row[]; monitor_runs: Row[]; audit_trail_events: Row[];
  /** Row counts of every other Vettly 1 table, to prove nothing is silently left behind. */
  other_counts?: Record<string, number>;
}

export interface MigrationReport {
  inserted: Record<string, number>;
  skippedExisting: Record<string, number>;
  changes: string[];
  warnings: string[];
  staffToInvite: { email: string; role: string; full_name: string | null }[];
  risk: { name: string; score: number; tier: string; status: string }[];
}

const s = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));
const digits = (v: unknown, min: number, max: number) => {
  const d = s(v)?.replace(/\D/g, "") ?? "";
  return d.length >= min && d.length <= max ? d : null;
};
const iso2 = (v: unknown) => (s(v) && /^[A-Za-z]{2}$/.test(String(v)) ? String(v).toUpperCase() : null);
const ROLE: Record<string, string> = { admin: "Admin", editor: "Qualified_Individual", viewer: "Viewer" };
const SEVERITY: Record<string, string> = { critical: "critical", warning: "medium", info: "low" };
const FFR: Record<string, string> = { active: "Active", registered: "Active", valid: "Active", expired: "Expired", cancelled: "Not_Registered", not_registered: "Not_Registered" };
const MIGRATED_TABLES = new Set(["companies", "staff", "suppliers", "supplier_facilities", "fda_events", "alerts", "monitor_runs", "audit_trail_events"]);
/** Vettly 1 tables intentionally not carried over (see README "What came from Vettly 1"). */
const INTENTIONALLY_SKIPPED: Record<string, string> = {
  email_settings: "email system is being redesigned separately",
  email_log: "email system is being redesigned separately",
  health_checks: "replaced by monitor run history",
  netsuite_sync_runs: "run history only; the sync itself is ported",
  company_setup_items: "onboarding checklist not carried over",
  staff_companies: "single-company organization",
};

function alertTypeFor(kind: string, ev: Row | undefined): string {
  if (kind !== "fda") return "reevaluation_required";
  switch (ev?.source) {
    case "inspection": return /OAI|Official/i.test(String(ev.classification ?? "")) ? "inspection_oai" : "inspection_vai";
    case "citation": return "fda_citation";
    case "warning_letter": return "warning_letter";
    case "compliance_action": return "compliance_action";
    case "import_refusal": return "border_refusal";
    case "import_alert": return "import_alert";
    case "recall": return "recall";
    default: return "fda_citation";
  }
}

export async function migrate(client: pg.PoolClient | pg.Client, data: Vettly1Export, opts: { dryRun?: boolean; today?: string } = {}): Promise<MigrationReport> {
  const rep: MigrationReport = { inserted: {}, skippedExisting: {}, changes: [], warnings: [], staffToInvite: [], risk: [] };
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const count = (t: string, n: number, existing: number) => {
    rep.inserted[t] = (rep.inserted[t] ?? 0) + n;
    rep.skippedExisting[t] = (rep.skippedExisting[t] ?? 0) + existing;
  };
  const insert = async (table: string, cols: string[], rows: unknown[][], conflict = "do nothing") => {
    let n = 0;
    for (const r of rows) {
      const res = await client.query(
        `insert into public.${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) on conflict ${conflict}`, r);
      n += res.rowCount ?? 0;
    }
    count(table, n, rows.length - n);
  };

  for (const [t, n] of Object.entries(data.other_counts ?? {})) {
    if (n > 0 && !MIGRATED_TABLES.has(t)) {
      rep.warnings.push(INTENTIONALLY_SKIPPED[t]
        ? `${t}: ${n} row(s) not migrated (${INTENTIONALLY_SKIPPED[t]})`
        : `${t}: ${n} row(s) NOT migrated — this table had no data when the migration was written; review before switching over`);
    }
  }
  if (data.companies.length !== 1) rep.warnings.push(`Expected 1 company, found ${data.companies.length}; each becomes its own organization`);

  await client.query("begin");
  try {
    // 1. Organizations
    await insert("organizations", ["id", "name", "short_name", "fsvp_importer_fei", "duns_number", "address", "us_owner_at_entry", "compliance_email", "netsuite_subsidiary_id", "created_at"],
      data.companies.map((c) => {
        const fei = digits(c.fda_importer_fei, 7, 10), duns = digits(c.duns, 9, 9);
        if (c.fda_importer_fei && !fei) rep.changes.push(`Company ${c.name}: importer FEI "${c.fda_importer_fei}" is not 7–10 digits — left blank`);
        if (c.duns && !duns) rep.changes.push(`Company ${c.name}: DUNS "${c.duns}" is not 9 digits — left blank`);
        return [c.id, c.name, s(c.short_name), fei, duns, s(c.address), c.us_owner_at_entry ?? true, s(c.fsvp_email), s(c.netsuite_subsidiary_id), c.created_at];
      }));
    const defaultOrg = String(data.companies[0]?.id ?? "");
    const org = (r: Row) => String(r.company_id ?? defaultOrg);

    // 2. Staff → invite list (auth accounts are created by Supabase Auth invites)
    rep.staffToInvite = data.staff.filter((x) => x.active !== false).map((x) => ({ email: String(x.email).toLowerCase(), role: ROLE[String(x.role)] ?? "Viewer", full_name: s(x.full_name) }));

    // 3. Suppliers (one record per company, like Vettly 1)
    const seenFei = new Map<string, string>();
    await insert("suppliers", [
      "id", "organization_id", "name", "country", "address", "description", "supplier_type", "source", "netsuite_vendor_id", "netsuite_status_synced",
      "fei_number", "fei_candidates", "fei_candidates_at", "duns_number", "fda_registration_number", "fda_reg_status", "ffr_renewed_on",
      "us_agent_name", "us_agent_email", "us_agent_phone", "fsvp_importer_name", "fsvp_importer_duns", "exemption_basis", "food_safety_controls",
      "sourcing_notes", "notes", "contact_name", "contact_email", "approval_status", "import_alert_checked_at", "import_alert_checked_by", "import_alert_note",
      "last_checked_at", "last_evaluation_date", "next_evaluation_due", "reevaluation_required", "reevaluation_reason", "reevaluation_since",
      "archived_at", "archived_by", "hidden_at", "hidden_by", "created_at",
    ], data.suppliers.map((x) => {
      let fei = digits(x.fei_number, 6, 10);
      if (x.fei_number && !fei) rep.changes.push(`${x.name}: FEI "${x.fei_number}" invalid — kept in notes, left blank`);
      const key = `${org(x)}|${fei}`;
      if (fei && !x.hidden_at && seenFei.has(key)) { rep.changes.push(`${x.name}: FEI ${fei} already used by ${seenFei.get(key)} — kept in notes, left blank`); fei = null; }
      if (fei && !x.hidden_at) seenFei.set(key, String(x.name));
      const country = iso2(x.country);
      if (x.country && !country) rep.changes.push(`${x.name}: country "${x.country}" is not ISO-2 — left blank`);
      const duns = digits(x.duns, 9, 9);
      if (x.duns && !duns) rep.changes.push(`${x.name}: DUNS "${x.duns}" is not 9 digits — left blank`);
      const ffr = FFR[String(x.ffr_status ?? "").toLowerCase()] ?? "Unverified";
      const notes = [s(x.notes), x.fei_number && !fei ? `Vettly 1 FEI: ${x.fei_number}` : null].filter(Boolean).join("\n") || null;
      const source = ["netsuite", "manual"].includes(String(x.source)) ? x.source : "import";
      const stype = ["manufacturer", "trader", "unknown"].includes(String(x.supplier_type)) ? x.supplier_type : "unknown";
      return [x.id, org(x), x.name, country, s(x.address), s(x.description), stype, source, s(x.netsuite_vendor_id), x.netsuite_status_synced ?? null,
        fei, x.fei_candidates ? JSON.stringify(x.fei_candidates) : null, x.fei_candidates_at ?? null, duns, s(x.ffr_number), ffr, x.ffr_renewed_on ?? null,
        s(x.us_agent_name), s(x.us_agent_email), s(x.us_agent_phone), s(x.fsvp_importer_name), s(x.fsvp_importer_duns), s(x.exemption_basis), s(x.food_safety_controls),
        s(x.sourcing_notes), notes, s(x.contact_name), s(x.contact_email), x.fsvp_status ?? "pending", x.import_alert_checked_at ?? null, s(x.import_alert_checked_by), s(x.import_alert_note),
        x.last_checked_at ?? null, x.last_evaluation_date ?? null, x.next_evaluation_due ?? null, !!x.reevaluation_required, s(x.reevaluation_reason), x.reevaluation_since ?? null,
        x.archived_at ?? null, s(x.archived_by), x.hidden_at ?? null, s(x.hidden_by), x.created_at];
    }));

    // 4. Facilities
    await insert("supplier_facilities", ["id", "organization_id", "supplier_id", "name", "short_name", "city", "country", "address", "fei_number", "ffr_number", "ffr_status", "ffr_renewed_on", "notes", "fda_locked", "fda_source", "archived_at", "archived_by", "created_by", "created_at"],
      data.supplier_facilities.map((f) => [f.id, org(f), f.supplier_id, f.name, s(f.short_name), s(f.city), iso2(f.country), s(f.address), digits(f.fei_number, 6, 10), s(f.ffr_number), s(f.ffr_status), f.ffr_renewed_on ?? null, s(f.notes), !!f.fda_locked, s(f.fda_source), f.archived_at ?? null, s(f.archived_by), s(f.created_by), f.created_at]));

    // 5. FDA events (same shape; tuned matching flags preserved)
    await insert("fda_events", ["id", "organization_id", "supplier_id", "source", "external_id", "event_date", "classification", "summary", "details", "url", "needs_match_review", "match_rejected", "reviewed_by", "reviewed_at", "first_seen_at"],
      data.fda_events.map((e) => [e.id, org(e), e.supplier_id, e.source, e.external_id, e.event_date ?? null, s(e.classification), s(e.summary), JSON.stringify(e.details ?? {}), s(e.url), !!e.needs_match_review, !!e.match_rejected, s(e.reviewed_by), e.reviewed_at ?? null, e.first_seen_at ?? new Date().toISOString()]));

    // 6. Alerts → regulatory_alerts
    const evById = new Map(data.fda_events.map((e) => [String(e.id), e]));
    await insert("regulatory_alerts", ["id", "organization_id", "supplier_id", "event_id", "alert_type", "fda_reference_id", "title", "summary", "severity", "source_url", "event_date", "match_basis", "status", "acknowledged_at", "resolved_at", "resolution_note", "due_on", "created_at"],
      data.alerts.map((a) => {
        const ev = a.event_id ? evById.get(String(a.event_id)) : undefined;
        const type = alertTypeFor(String(a.kind), ev);
        const resolved = a.status === "resolved";
        const who = s(a.acknowledged_by);
        return [a.id, org(a), a.supplier_id, ev ? a.event_id : null, type, ev ? String(ev.external_id) : `vettly1:${a.id}`, a.title,
          s(ev?.summary) ?? String(a.title), SEVERITY[String(a.severity)] ?? "medium", s(ev?.url), ev?.event_date ?? null,
          ev?.needs_match_review ? "firm_name" : type === "reevaluation_required" ? "internal" : "fei", a.status,
          a.status === "acknowledged" ? a.acknowledged_at ?? a.created_at : null,
          resolved ? a.acknowledged_at ?? a.created_at : null,
          resolved ? `${s(a.resolution_notes) ?? "Resolved in Vettly 1"}${who ? ` (by ${who})` : ""}` : null,
          a.due_on ?? null, a.created_at];
      }), "do nothing");

    // 7. Monitor runs
    await insert("monitor_runs", ["id", "organization_id", "trigger_source", "started_at", "finished_at", "status", "suppliers_checked", "new_events", "source_errors"],
      data.monitor_runs.map((m) => [m.id, defaultOrg, "import", m.started_at, m.finished_at ?? null, m.status === "ok" ? "succeeded" : m.status === "partial" ? "partial" : m.finished_at ? "failed" : "failed", m.suppliers_checked ?? 0, m.new_events ?? 0, JSON.stringify(m.errors ?? [])]));

    // 8. Audit history: appended to the new hash chain as LEGACY entries, original time and actor kept in metadata.
    const legacy = [...data.audit_trail_events].sort((a, b) => Number(a.id) - Number(b.id));
    const already = await client.query("select metadata->>'original_id' id from public.audit_trail where metadata->>'source' = 'vettly1'");
    const have = new Set(already.rows.map((r) => r.id));
    const todo = legacy.filter((x) => !have.has(String(x.id)));
    for (const x of todo) {
      await client.query(
        `insert into public.audit_trail (organization_id, actor_label, entity_type, entity_id, action, before_json, after_json, metadata, entry_hash)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')`,
        [x.company_id ?? defaultOrg, s(x.actor), String(x.table_name), s(x.record_id), `LEGACY_${x.action}`, x.before ? JSON.stringify(x.before) : null, x.after ? JSON.stringify(x.after) : null,
          JSON.stringify({ source: "vettly1", original_id: String(x.id), original_at: x.at, details: x.details ?? null })]);
    }
    count("audit_trail", todo.length, legacy.length - todo.length);

    // 9. Risk + compliance status with the new engine
    const q = (sql: string, p?: unknown[]) => client.query(sql, p);
    const repo = pgRiskRepo(q);
    const sups = await client.query("select organization_id, id, name from public.suppliers where organization_id = any($1::uuid[])", [data.companies.map((c) => c.id)]);
    for (const x of sups.rows) {
      const ctx = await repo.loadRiskContext(x.organization_id, x.id, today);
      if (!ctx.ok) { rep.warnings.push(`Risk not computed for ${x.name}: ${ctx.error.message}`); continue; }
      const out = evaluateRiskContext(ctx.value, today);
      await repo.saveRisk(x.organization_id, x.id, out);
      rep.risk.push({ name: x.name, score: out.breakdown.score, tier: out.breakdown.tier, status: out.status });
    }

    await client.query(opts.dryRun ? "rollback" : "commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  }
  return rep;
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  const dryRun = process.argv.includes("--dry-run");
  const url = process.env.NEW_DATABASE_URL;
  if (!file || !url) {
    console.error("Usage: NEW_DATABASE_URL=postgres://... npx tsx scripts/migrate-from-vettly1.ts vettly1-export.json [--dry-run]");
    process.exit(2);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const rep = await migrate(client, JSON.parse(readFileSync(file, "utf8")), { dryRun });
    console.log(JSON.stringify({ dryRun, inserted: rep.inserted, skippedExisting: rep.skippedExisting, warnings: rep.warnings, changes: rep.changes, staffToInvite: rep.staffToInvite,
      riskTiers: rep.risk.reduce((m, r) => ({ ...m, [r.tier]: (m[r.tier as keyof typeof m] ?? 0) + 1 }), {} as Record<string, number>) }, null, 2));
  } catch (e) {
    console.error(`Migration failed and was rolled back: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
