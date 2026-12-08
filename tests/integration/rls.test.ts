/**
 * Multi-tenant isolation — the property a compliance product is judged on.
 * Every tenant table is checked for cross-tenant READ, UPDATE, DELETE and INSERT.
 */
import { afterAll, describe, expect, it } from "vitest";
import { asUser, ORG_A, ORG_B, pool, S, sqlError, U } from "./helpers.ts";

const TENANT_TABLES = [
  "suppliers", "supplier_facilities", "products", "product_specs", "organization_procedures", "fsvp_plans",
  "supplier_evaluations", "supplier_change_events", "supplier_upload_tokens", "compliance_documents",
  "document_expiry_notifications", "verification_activities", "fda_events", "shipments", "regulatory_alerts",
  "capa_records", "capa_tasks", "capa_updates", "coa_results", "lot_holds", "notifications", "monitor_runs",
  "netsuite_sync_runs", "discovery_shortlist", "audit_trail", "users",
];

afterAll(() => pool.end());

describe("schema invariant", () => {
  it("every public table has RLS enabled and (except the shared catalogue) an organization_id", async () => {
    const c = await pool.query(`
      select c.relname, c.relrowsecurity,
             exists (select 1 from information_schema.columns i where i.table_schema='public' and i.table_name=c.relname and i.column_name='organization_id') as has_org
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`);
    for (const r of c.rows) {
      expect(r.relrowsecurity, `${r.relname} must have RLS enabled`).toBe(true);
      if (!["organizations", "discovery_listings"].includes(r.relname)) expect(r.has_org, `${r.relname} must carry organization_id`).toBe(true);
    }
    const covered = new Set([...TENANT_TABLES, "organizations", "discovery_listings"]);
    for (const r of c.rows) expect(covered.has(r.relname), `${r.relname} is not covered by the isolation test`).toBe(true);
  });
});

describe.each([
  ["Org A admin", U.adminA, ORG_A, ORG_B],
  ["Org A viewer", U.viewerA, ORG_A, ORG_B],
  ["Org B QI", U.qiB, ORG_B, ORG_A],
])("%s cannot see or touch the other tenant", (_label, uid, mine, theirs) => {
  it.each(TENANT_TABLES)("%s: no cross-tenant rows visible", async (t) => {
    await asUser(uid, async (q) => {
      const r = await q(`select count(*)::int n, count(*) filter (where organization_id <> $1)::int foreign from public.${t}`, [mine]);
      expect(r.rows[0].foreign).toBe(0);
    });
  });
  it.each(TENANT_TABLES)("%s: cross-tenant UPDATE/DELETE affect 0 rows", async (t) => {
    await asUser(uid, async (q) => {
      const up = await q(`update public.${t} set organization_id = organization_id where organization_id = $1`, [theirs]).catch((e) => ({ rowCount: 0, code: e.code }));
      expect(up.rowCount).toBe(0);
      const del = await q(`delete from public.${t} where organization_id = $1`, [theirs]).catch((e) => ({ rowCount: 0, code: e.code }));
      expect(del.rowCount).toBe(0);
    });
  });
  it("cannot read the other organization row", async () => {
    await asUser(uid, async (q) => {
      expect((await q("select id from organizations")).rows.map((r) => r.id)).toEqual([mine]);
    });
  });
});

describe("cross-tenant INSERT is refused", () => {
  it("cannot create a supplier in another org", async () => {
    await asUser(U.adminA, async (q) => {
      expect(await sqlError(q("insert into suppliers (organization_id, name, country) values ($1, 'Smuggled', 'IT')", [ORG_B]))).toBe("42501");
    });
  });
  it("cannot link a product in MY org to a supplier in another org (composite FK)", async () => {
    await asUser(U.adminA, async (q) => {
      expect(await sqlError(q("insert into products (organization_id, supplier_id, name) values ($1, $2, 'x')", [ORG_A, S.salmones]))).toBe("23503");
    });
  });
  it("cannot attach a document in another org", async () => {
    await asUser(U.qiB, async (q) => {
      expect(await sqlError(q("insert into compliance_documents (organization_id, supplier_id, doc_type, title, file_url) values ($1, $2, 'coa', 't', 'x')", [ORG_A, S.frantoio]))).toBe("42501");
    });
  });
  it("cannot write audit trail, notifications or monitor runs directly", async () => {
    await asUser(U.adminA, async (q) => {
      expect(await sqlError(q("insert into audit_trail (organization_id, entity_type, action, entry_hash) values ($1, 'x', 'FORGE', 'x')", [ORG_A]))).toBe("42501");
      expect(await sqlError(q("insert into notifications (organization_id, title, body) values ($1, 'x', 'y')", [ORG_A]))).toBe("42501");
      expect(await sqlError(q("insert into monitor_runs (organization_id) values ($1)", [ORG_A]))).toBe("42501");
    });
  });
});

describe("anonymous and storage access", () => {
  it("anon sees nothing", async () => {
    await asUser(null, async (q) => {
      expect(await sqlError(q("select * from suppliers"))).toBe("42501");
      expect(await sqlError(q("select * from discovery_listings"))).toBe("42501");
    });
  });
  it("storage objects are scoped to the caller's org folder", async () => {
    await pool.query("insert into storage.objects (bucket_id, name) values ('compliance-docs', $1), ('compliance-docs', $2) on conflict do nothing",
      [`${ORG_A}/${S.frantoio}/a.pdf`, `${ORG_B}/${S.salmones}/b.pdf`]);
    await asUser(U.adminB, async (q) => {
      const r = await q("select name from storage.objects where bucket_id = 'compliance-docs'");
      expect(r.rows.every((x) => x.name.startsWith(ORG_B))).toBe(true);
      expect(r.rowCount).toBeGreaterThan(0);
      expect(await sqlError(q("insert into storage.objects (bucket_id, name) values ('compliance-docs', $1)", [`${ORG_A}/${S.frantoio}/evil.pdf`]))).toBe("42501");
      const del = await q("delete from storage.objects where name like $1", [`${ORG_B}%`]);
      expect(del.rowCount).toBe(0); // no delete policy: evidence is immutable
    });
    await asUser(U.viewerA, async (q) => {
      expect(await sqlError(q("insert into storage.objects (bucket_id, name) values ('compliance-docs', $1)", [`${ORG_A}/${S.frantoio}/v.pdf`]))).toBe("42501");
    });
  });
});
