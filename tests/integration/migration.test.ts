/** Vettly 1 → 2 migration on SYNTHETIC data (real exports are never committed). Dry-run = rolled back. */
import { afterAll, describe, expect, it } from "vitest";
import { pool } from "./helpers.ts";
import { migrate, type Vettly1Export } from "../../scripts/migrate-from-vettly1.ts";

afterAll(() => pool.end());
const CO = "c0000000-0000-4000-8000-000000000001";
const sup = (id: string, o: Record<string, unknown>) => ({ id, company_id: CO, name: `Supplier ${id.slice(-2)}`, fsvp_status: "pending", source: "netsuite", supplier_type: "unknown", reevaluation_required: false, created_at: "2026-01-01T00:00:00Z", ...o });
const data: Vettly1Export = {
  companies: [{ id: CO, name: "VICS Foods (test)", short_name: "VICS", fda_importer_fei: "not-a-fei", duns: null, us_owner_at_entry: true, created_at: "2026-01-01T00:00:00Z" }],
  staff: [{ email: "Marcus@Example.test", full_name: "Marcus", role: "admin", active: true }, { email: "viewer@example.test", role: "viewer", active: true }, { email: "gone@example.test", role: "editor", active: false }],
  suppliers: [
    sup("d0000000-0000-4000-8000-000000000001", { fei_number: 3012345678, country: "PT" }),
    sup("d0000000-0000-4000-8000-000000000002", { fei_number: 3012345678, country: "PT" }), // duplicate FEI
    sup("d0000000-0000-4000-8000-000000000003", { fei_number: 12, country: "Portugal", fsvp_status: "not_required", archived_at: "2026-02-01T00:00:00Z" }),
  ],
  supplier_facilities: [{ id: "e0000000-0000-4000-8000-000000000001", company_id: CO, supplier_id: "d0000000-0000-4000-8000-000000000001", name: "Plant 2", fei_number: 3099999999, fda_locked: true, created_at: "2026-01-01T00:00:00Z" }],
  fda_events: [
    { id: "f0000000-0000-4000-8000-000000000001", company_id: CO, supplier_id: "d0000000-0000-4000-8000-000000000001", source: "import_refusal", external_id: "SH-1", event_date: "2026-06-01", classification: "Charges SALMONELLA", summary: "Refused", details: {}, needs_match_review: true, match_rejected: false, first_seen_at: "2026-06-02T00:00:00Z" },
    { id: "f0000000-0000-4000-8000-000000000002", company_id: CO, supplier_id: "d0000000-0000-4000-8000-000000000001", source: "inspection", external_id: "I-1", event_date: "2025-03-01", classification: "OAI", summary: "Inspection", details: {}, needs_match_review: false, match_rejected: false, first_seen_at: "2025-03-02T00:00:00Z" },
  ],
  alerts: [
    { id: "a1000000-0000-4000-8000-000000000001", company_id: CO, supplier_id: "d0000000-0000-4000-8000-000000000001", event_id: "f0000000-0000-4000-8000-000000000001", kind: "fda", severity: "critical", title: "FDA import refusal (matched by name - confirm)", status: "open", created_at: "2026-06-02T00:00:00Z" },
    { id: "a1000000-0000-4000-8000-000000000002", company_id: CO, supplier_id: "d0000000-0000-4000-8000-000000000001", event_id: "f0000000-0000-4000-8000-000000000002", kind: "fda", severity: "critical", title: "FDA inspection classified OAI", status: "resolved", acknowledged_by: "marcus@example.test", acknowledged_at: "2026-03-05T00:00:00Z", resolution_notes: "Reviewed", created_at: "2025-03-02T00:00:00Z" },
    { id: "a1000000-0000-4000-8000-000000000003", company_id: CO, supplier_id: "d0000000-0000-4000-8000-000000000001", event_id: null, kind: "reevaluation_required", severity: "critical", title: "Re-evaluation required", status: "open", created_at: "2026-06-02T00:00:00Z" },
  ],
  monitor_runs: [{ id: "b1000000-0000-4000-8000-000000000001", started_at: "2026-12-01T06:00:00Z", finished_at: "2026-12-01T06:01:00Z", status: "ok", suppliers_checked: 3, new_events: 2, errors: [] }],
  audit_trail_events: [{ id: 7, at: "2026-01-01T00:00:00Z", actor: "marcus@example.test", table_name: "suppliers", record_id: "d0000000-0000-4000-8000-000000000001", action: "INSERT", before: null, after: { name: "x" }, company_id: CO }],
  other_counts: { email_log: 4, supplier_foods: 0, lot_holds: 2 },
};

describe("Vettly 1 migration (dry run, rolled back)", () => {
  it("maps every row, reports every change, and never drops data silently", async () => {
    const c = await pool.connect();
    try {
      const rep = await migrate(c, data, { dryRun: true, today: "2026-12-08" });
      expect(rep.inserted).toMatchObject({ organizations: 1, suppliers: 3, supplier_facilities: 1, fda_events: 2, regulatory_alerts: 3, monitor_runs: 1, audit_trail: 1 });
      expect(rep.changes).toEqual(expect.arrayContaining([
        expect.stringMatching(/importer FEI "not-a-fei"/),
        expect.stringMatching(/FEI 3012345678 already used/),
        expect.stringMatching(/FEI "12" invalid/),
        expect.stringMatching(/country "Portugal" is not ISO-2/),
      ]));
      expect(rep.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/^email_log: 4 row\(s\) not migrated \(email/), expect.stringMatching(/^lot_holds: 2 row\(s\) NOT migrated/)]));
      expect(rep.staffToInvite).toEqual([{ email: "marcus@example.test", role: "Admin", full_name: "Marcus" }, { email: "viewer@example.test", role: "Viewer", full_name: null }]);
      expect(rep.risk).toHaveLength(3);
      const left = await c.query("select count(*)::int n from organizations where id = $1", [CO]);
      expect(left.rows[0].n).toBe(0); // dry run rolled back
    } finally {
      c.release();
    }
  });

  it("maps alert kinds, severities, name matches and resolutions", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      // Run for real inside an outer transaction we roll back, to inspect the rows.
      const inner = { query: (sql: string, p?: unknown[]) => (/^(begin|commit|rollback)$/.test(sql) ? Promise.resolve({ rowCount: 0, rows: [] }) : c.query(sql, p)) } as unknown as typeof c;
      await migrate(inner, data, { today: "2026-12-08" });
      const a = await c.query("select id, alert_type, severity, match_basis, status, resolution_note from regulatory_alerts where organization_id = $1 order by id", [CO]);
      expect(a.rows.map((r) => [r.alert_type, r.severity, r.match_basis, r.status])).toEqual([
        ["border_refusal", "critical", "firm_name", "open"], ["inspection_oai", "critical", "fei", "resolved"], ["reevaluation_required", "critical", "internal", "open"],
      ]);
      expect(a.rows[1].resolution_note).toBe("Reviewed (by marcus@example.test)");
      const audit = await c.query("select action, actor_label, metadata->>'original_at' t from audit_trail where metadata->>'source' = 'vettly1'");
      expect(audit.rows[0]).toEqual({ action: "LEGACY_INSERT", actor_label: "marcus@example.test", t: "2026-01-01T00:00:00Z" });
      expect((await c.query("select * from verify_audit_chain($1)", [CO])).rows[0].ok).toBe(true);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
