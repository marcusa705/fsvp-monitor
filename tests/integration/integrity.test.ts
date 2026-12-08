/** Role enforcement, QI signing, immutability, audit chain, guarded fields, CAPA and tokens. */
import { afterAll, describe, expect, it } from "vitest";
import { asService, asUser, ORG_A, pool, S, sqlError, U } from "./helpers.ts";

afterAll(() => pool.end());
const DRAFT_PLAN = "44444444-0000-4000-8000-000000000003";
const SIGNED_PLAN = "44444444-0000-4000-8000-000000000001";
const ATTEST = "I have reviewed this hazard analysis and verification plan.";

async function completeDraft(q: (s: string, p?: unknown[]) => Promise<unknown>) {
  await q(`update fsvp_plans set hazard_analysis_json = jsonb_set(hazard_analysis_json, '{factors_considered}', '["sanitation"]'),
           verification_type = 'onsite_audit', verification_frequency = 'annual',
           verification_justification = 'SAHCODHA (Listeria) controlled by supplier: annual onsite audit' where id = $1`, [DRAFT_PLAN]);
}

describe("role enforcement", () => {
  it("Viewer can read but not write", async () => {
    await asUser(U.viewerA, async (q) => {
      expect((await q("select count(*)::int n from suppliers")).rows[0].n).toBe(6);
      const up = await q("update suppliers set notes = 'x' where id = $1", [S.frantoio]);
      expect(up.rowCount).toBe(0);
      expect(await sqlError(q("insert into capa_records (organization_id, supplier_id, title, issue_description) values ($1,$2,'t','d')", [ORG_A, S.frantoio]))).toBe("42501");
    });
  });
  it("non-admins cannot change roles; nobody changes their own role", async () => {
    await asUser(U.qiA, async (q) => {
      expect(await sqlError(q("update users set role = 'Admin' where id = $1", [U.qiA]))).toBe("42501");
    });
    await asUser(U.adminA, async (q) => {
      expect((await q("update users set role = 'Qualified_Individual' where id = $1", [U.viewerA])).rowCount).toBe(1);
      expect(await sqlError(q("update users set role = 'Viewer' where id = $1", [U.adminA]))).toBe("42501");
      expect(await sqlError(q("update users set organization_id = 'b0000000-0000-4000-8000-000000000001' where id = $1", [U.viewerA]))).toMatch(/42501|23503/);
    });
  });
  it("risk score and compliance status cannot be edited by users", async () => {
    await asUser(U.adminA, async (q) => {
      expect(await sqlError(q("update suppliers set risk_score = 1, risk_tier = 'Low' where id = $1", [S.mekong]))).toBe("42501");
      const ins = await q("insert into suppliers (organization_id, name, country, risk_score, status) values ($1, 'New Co', 'IT', 1, 'Compliant') returning risk_score, status", [ORG_A]);
      expect(ins.rows[0]).toEqual({ risk_score: null, status: "Pending" });
    });
    await asService(async (q) => {
      expect((await q("update suppliers set risk_score = 50 where id = $1", [S.mekong])).rowCount).toBe(1);
    });
  });
});

describe("QI sign-off", () => {
  it("only a Qualified Individual with credentials can sign; Admin and Viewer cannot", async () => {
    for (const uid of [U.adminA, U.viewerA]) {
      await asUser(uid, async (q) => {
        expect(await sqlError(q("select sign_fsvp_plan($1, $2)", [DRAFT_PLAN, ATTEST]))).toBe("42501");
      });
    }
  });
  it("the QI signs: hash stored, previous version superseded, audit SIGN entry, then immutable", async () => {
    await asUser(U.qiA, async (q) => {
      await completeDraft(q);
      const r = await q("select * from sign_fsvp_plan($1, $2)", [DRAFT_PLAN, ATTEST]);
      expect(r.rows[0]).toMatchObject({ status: "signed", qi_signed_by: U.qiA });
      expect(r.rows[0].signature_hash).toMatch(/^[0-9a-f]{64}$/);
      const audit = await q("select action, metadata from audit_trail where entity_id = $1 and action = 'SIGN'", [DRAFT_PLAN]);
      expect(audit.rows[0].metadata.qi_email).toBe("qi@harborvine.test");
      expect(await sqlError(q("update fsvp_plans set verification_justification = 'changed' where id = $1", [DRAFT_PLAN]))).toBe("42501");
      expect((await q("delete from fsvp_plans where id = $1", [DRAFT_PLAN])).rowCount).toBe(0); // QI: no delete policy
      expect(await sqlError(q("select sign_fsvp_plan($1, $2)", [DRAFT_PLAN, ATTEST]))).toBe("55000");
    });
    await asUser(U.adminA, async (q) => {
      expect(await sqlError(q("delete from fsvp_plans where id = $1", [SIGNED_PLAN]))).toBe("42501"); // Admin: trigger blocks
    });
  });
  it("a designated Admin-QI can sign (Org B)", async () => {
    await asUser(U.adminB, async (q) => {
      const p = await q(`insert into fsvp_plans (organization_id, supplier_id, product_id, hazard_analysis_json, verification_type, verification_frequency, verification_justification)
        values ('b0000000-0000-4000-8000-000000000001', $1, '33333333-0000-4000-8000-0000000000b1',
        '{"hazards":[{"id":"h","kind":"biological","hazard":"Listeria","severity":4,"likelihood":2,"sahcodha":true,"requires_control":true,"controlled_by":"supplier","rationale":"RTE risk"}]}',
        'onsite_audit', 'annual', 'Annual onsite audit for SAHCODHA hazard') returning id`, [S.salmones]);
      const r = await q("select (sign_fsvp_plan($1, $2)).status", [p.rows[0].id, ATTEST]);
      expect(r.rows[0].status).toBe("signed");
    });
  });
  it("refuses incomplete plans and clients forging signature fields", async () => {
    await asUser(U.qiA, async (q) => {
      expect(await sqlError(q("select sign_fsvp_plan($1, $2)", [DRAFT_PLAN, ATTEST]))).toBe("23514"); // no justification yet
      expect(await sqlError(q("select sign_fsvp_plan($1, 'too short')", [DRAFT_PLAN]))).toBe("22023");
      expect(await sqlError(q("update fsvp_plans set status = 'signed', qi_signed_by = $2, qi_signed_at = now(), signature_hash = 'x' where id = $1", [DRAFT_PLAN, U.qiA]))).toBe("42501");
      expect(await sqlError(q("update fsvp_plans set attestation = 'x' where id = $1", [SIGNED_PLAN]))).toBe("42501");
    });
  });
  it("signing an evaluation applies the approval decision and clears re-evaluation", async () => {
    await asUser(U.qiA, async (q) => {
      const e = await q(`insert into supplier_evaluations (organization_id, supplier_id, is_reevaluation, trigger_reason, factors_json, conclusion)
        values ($1, $2, true, 'Warning Letter', '{"hazards":"Salmonella"}', 'approve_conditional') returning id`, [ORG_A, S.malabar]);
      await q("select sign_supplier_evaluation($1, $2)", [e.rows[0].id, ATTEST]);
      const s = await q("select approval_status, reevaluation_required, next_evaluation_due from suppliers where id = $1", [S.malabar]);
      expect(s.rows[0]).toMatchObject({ approval_status: "conditional", reevaluation_required: false });
      expect(await sqlError(q("update supplier_evaluations set conclusion = 'approve' where id = $1", [e.rows[0].id]))).toBe("42501");
      expect((await q("update supplier_evaluations set voided_at = now(), voided_by = 'qi', void_reason = 'entered on wrong supplier' where id = $1", [e.rows[0].id])).rowCount).toBe(1);
    });
  });
});

describe("audit trail", () => {
  it("records changes with the actor, is append-only and the hash chain verifies", async () => {
    await asUser(U.adminA, async (q) => {
      await q("update suppliers set notes = 'audited change' where id = $1", [S.andes]);
      const a = await q("select actor_id, actor_label, action, after_json from audit_trail where entity_id = $1 order by id desc limit 1", [S.andes]);
      expect(a.rows[0]).toMatchObject({ actor_id: U.adminA, actor_label: "admin@harborvine.test", action: "UPDATE", after_json: { notes: "audited change" } });
      expect((await q("select * from verify_audit_chain($1)", [ORG_A])).rows[0].ok).toBe(true);
      expect(await sqlError(q("update audit_trail set action = 'X'"))).toBe("42501"); // UPDATE not granted at all
    });
    await asService(async (q) => {
      expect(await sqlError(q("update audit_trail set action = 'TAMPER' where organization_id = $1", [ORG_A]))).toBe("42501");
      expect(await sqlError(q("delete from audit_trail where organization_id = $1", [ORG_A]))).toBe("42501");
    });
  });
  it("detects tampering if the chain is altered at storage level", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("alter table audit_trail disable trigger audit_append_only");
      await c.query("update audit_trail set action = 'TAMPERED' where id = (select min(id) + 3 from audit_trail where organization_id = $1)", [ORG_A]);
      const r = await c.query("select * from verify_audit_chain($1)", [ORG_A]);
      expect(r.rows[0].ok).toBe(false);
      expect(r.rows[0].first_bad_id).not.toBeNull();
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});

describe("CAPA", () => {
  const CAPA = "77777777-0000-4000-8000-000000000001";
  const close = `update capa_records set status = 'closed', root_cause = 'Probe drift', corrective_action = 'Probe replaced; revalidated',
                 closure_verification = '3 lots negative', effectiveness_verified = true where id = $1`;
  it("cannot close with open tasks; Admin (non-QI) cannot close", async () => {
    await asUser(U.qiA, async (q) => expect(await sqlError(q(close, [CAPA]))).toBe("23514"));
    await asUser(U.adminA, async (q) => {
      await q("update capa_tasks set is_done = true, done_at = now() where capa_id = $1", [CAPA]);
      expect(await sqlError(q(close, [CAPA]))).toBe("42501");
    });
  });
  it("QI closes once tasks are done; closer stamped by server; updates are append-only", async () => {
    await asUser(U.qiA, async (q) => {
      await q("update capa_tasks set is_done = true, done_at = now() where capa_id = $1", [CAPA]);
      const r = await q(close + " returning closed_by, closed_at", [CAPA]);
      expect(r.rows[0].closed_by).toBe(U.qiA);
      expect(await sqlError(q("update capa_records set title = 'x' where id = $1", [CAPA]))).toBe("42501");
      // No UPDATE policy: the rows are invisible to updates (and a trigger blocks even the service role).
      expect((await q("update capa_updates set body = 'rewritten' where capa_id = $1", [CAPA])).rowCount).toBe(0);
      expect(await sqlError(q("insert into capa_updates (organization_id, capa_id, update_type, body, author_id) values ($1,$2,'note','forged author',$3)", [ORG_A, CAPA, U.adminA]))).toBe("42501");
    });
  });
});

describe("magic-link tokens", () => {
  it("capa_updates are append-only even for the service role", async () => {
    await asService(async (q) => expect(await sqlError(q("update capa_updates set body = 'x'"))).toBe("42501"));
  });
  it("only the service role can redeem; uses are counted atomically; expired/revoked refused", async () => {
    const hash = "ab".repeat(32);
    await asService(async (q) => {
      await q("insert into supplier_upload_tokens (organization_id, supplier_id, token_hash, expires_at, max_uses) values ($1,$2,$3, now() + interval '14 days', 2)", [ORG_A, S.anatolia, hash]);
      expect((await q("select (redeem_upload_token($1)).use_count", [hash])).rows[0].use_count).toBe(1);
      expect((await q("select (redeem_upload_token($1)).use_count", [hash])).rows[0].use_count).toBe(2);
      expect(await sqlError(q("select redeem_upload_token($1)", [hash]))).toBe("P0002");
      await q("insert into supplier_upload_tokens (organization_id, supplier_id, token_hash, expires_at, revoked_at) values ($1,$2,$3, now() + interval '1 day', now())", [ORG_A, S.anatolia, "cd".repeat(32)]);
      expect(await sqlError(q("select redeem_upload_token($1)", ["cd".repeat(32)]))).toBe("P0002");
      expect(await sqlError(q("insert into supplier_upload_tokens (organization_id, supplier_id, token_hash, expires_at) values ($1,$2,$3, now() + interval '60 days')", [ORG_A, S.anatolia, "ef".repeat(32)]))).toBe("23514");
    });
    await asUser(U.adminA, async (q) => expect(await sqlError(q("select redeem_upload_token($1)", ["ab".repeat(32)]))).toBe("42501"));
  });
});
