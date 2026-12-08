/**
 * Extraction → human confirmation, end to end at the database boundary:
 * AI output is stored on a pending_review row; it becomes an active record only
 * when a writer confirms it; the confirmer is stamped by the server; AI output is
 * write-once; confirmed records are immutable.
 */
import { afterAll, describe, expect, it } from "vitest";
import { asUser, ORG_A, pool, S, sqlError, U } from "./helpers.ts";
import { buildConfirmation, MockDocumentExtractor } from "@core/extraction.ts";

afterAll(() => pool.end());
const today = new Date().toISOString().slice(0, 10);

async function pendingDoc(q: (s: string, p?: unknown[]) => Promise<{ rows: { id: string }[] }>) {
  const ai = await new MockDocumentExtractor(() => today).extract({ bytes: new Uint8Array([1]), mimeType: "application/pdf", filename: "BRCGS_cert.pdf" });
  if (!ai.ok) throw new Error("mock failed");
  const r = await q(`insert into compliance_documents (organization_id, supplier_id, doc_type, title, file_url, status, ai_extracted_metadata_json, extraction_provider)
                     values ($1, $2, 'other', 'Uploaded file', $3, 'pending_review', $4, 'mock') returning id`,
    [ORG_A, S.anatolia, `${ORG_A}/${S.anatolia}/x.pdf`, JSON.stringify(ai.value)]);
  return { id: r.rows[0].id, ai: ai.value };
}

describe("extraction confirmation flow", () => {
  it("a client cannot insert a document directly as active (no silent auto-save)", async () => {
    await asUser(U.qiA, async (q) => {
      expect(await sqlError(q(`insert into compliance_documents (organization_id, supplier_id, doc_type, title, file_url, status, issue_date)
        values ($1,$2,'coa','t','x','active', current_date)`, [ORG_A, S.anatolia]))).toBe("42501");
    });
  });

  it("pending → confirmed by a QI: confirmer stamped by server, diff stored, record then immutable", async () => {
    await asUser(U.qiA, async (q) => {
      const { id, ai } = await pendingDoc(q);
      const conf = buildConfirmation(ai, { ...ai.values, title: "BRCGS certificate", product_id: null, has_english_translation: true }, today);
      expect(conf.ok).toBe(true);
      if (!conf.ok) return;
      const p = conf.value.patch;
      const r = await q(`update compliance_documents set doc_type=$2, title=$3, issue_date=$4, expiry_date=$5, certifying_body=$6, gfsi_scheme=$7, audit_grade=$8,
                         language=$9, has_english_translation=$10, status='active', confirmation_diff_json=$11, confirmed_by=null
                         where id=$1 returning status, confirmed_by, confirmed_at`,
        [id, p.doc_type, p.title, p.issue_date, p.expiry_date, p.certifying_body, p.gfsi_scheme, p.audit_grade, p.language, p.has_english_translation, JSON.stringify(p.confirmation_diff_json)]);
      expect(r.rows[0]).toMatchObject({ status: "active", confirmed_by: U.qiA });
      expect(await sqlError(q("update compliance_documents set expiry_date = expiry_date + 365 where id = $1", [id]))).toBe("42501");
      expect(await sqlError(q("update compliance_documents set ai_extracted_metadata_json = '{}' where id = $1", [id]))).toBe("42501");
      expect((await q("delete from compliance_documents where id = $1", [id])).rowCount).toBe(0); // QI has no delete policy
    });
    await asUser(U.adminA, async (q) => {
      const id = (await q("select id from compliance_documents where status = 'active' and organization_id = $1 limit 1", [ORG_A])).rows[0].id;
      expect(await sqlError(q("delete from compliance_documents where id = $1", [id]))).toBe("42501"); // even Admin: retained records
    });
  });

  it("a Viewer cannot confirm", async () => {
    let id = "";
    await asUser(U.qiA, async (q) => { id = (await pendingDoc(q)).id; });
    // separate transaction is rolled back; use a committed fixture instead:
    const fixture = await pool.query("select id from compliance_documents where status = 'pending_review' and organization_id = $1 limit 1", [ORG_A]);
    await asUser(U.viewerA, async (q) => {
      const r = await q("update compliance_documents set status = 'active', issue_date = current_date where id = $1", [fixture.rows[0].id]);
      expect(r.rowCount).toBe(0);
    });
    expect(id).not.toBe("");
  });

  it("confirming without an issue date is refused by the database", async () => {
    await asUser(U.qiA, async (q) => {
      const { id } = await pendingDoc(q);
      expect(await sqlError(q("update compliance_documents set status = 'active' where id = $1", [id]))).toBe("23514");
    });
  });
});
