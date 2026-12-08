import "server-only";
import type { createUserClient } from "@/lib/supabase/server";
import type { BinderData } from "@core/binder.ts";
import type { HazardAnalysis } from "@core/hazard-analysis.ts";
import { ApiError } from "@/lib/api";
import { fromPostgresError } from "@core/result.ts";
import type { SessionUser } from "@/lib/session";

type Db = Awaited<ReturnType<typeof createUserClient>>;
// Untyped Supabase rows (no generated Database types in this prototype).
type Row = Record<string, any>;
const check = (r: { data: any; error: { code?: string; message?: string } | null }): any => {
  if (r.error) throw new ApiError(fromPostgresError(r.error));
  return r.data;
};

/** Gather everything FDA may ask for, through the USER's RLS-scoped client (cannot leak other tenants). */
export async function loadBinderData(db: Db, user: SessionUser, supplierId: string | null): Promise<BinderData> {
  const today = new Date().toISOString().slice(0, 10);
  // PostgREST builder types are too deep to express generically here.
  const scope = (q: any) => (supplierId ? q.eq("supplier_id", supplierId) : q);
  const [org, sup, plans, evals, users, procs, verifs, docs, capas, chain] = await Promise.all([
    db.from("organizations").select("name,fsvp_importer_fei,duns_number,address").single(),
    supplierId ? db.from("suppliers").select("id,name,country,fei_number,approval_status,risk_score,risk_tier,status").eq("id", supplierId) : db.from("suppliers").select("id,name,country,fei_number,approval_status,risk_score,risk_tier,status").is("hidden_at", null).is("archived_at", null).order("name"),
    scope(db.from("fsvp_plans").select("*,suppliers(name,country,fei_number),products(name,fda_product_code,fsvp_pathway),signer:qi_signed_by(full_name,email)").eq("status", "signed")),
    scope(db.from("supplier_evaluations").select("*,suppliers(name),products(name),signer:qi_signed_by(full_name)").not("qi_signed_at", "is", null).is("voided_at", null)),
    db.from("users").select("full_name,email,role,qi_designated,qi_credentials").eq("is_active", true),
    db.from("organization_procedures").select("procedure_key,title,version,approved_at,body,approver:approved_by(full_name)").eq("status", "approved"),
    scope(db.from("verification_activities").select("*,suppliers(name),products(name)").eq("status", "completed").is("voided_at", null)),
    scope(db.from("compliance_documents").select("id,title,doc_type,issue_date,expiry_date,certifying_body,file_url,mime_type,confirmed_at,language,has_english_translation,suppliers(name)").eq("status", "active").is("voided_at", null)),
    scope(db.from("capa_records").select("*,suppliers(name),capa_updates(created_at,update_type,body)").is("voided_at", null)),
    db.rpc("verify_audit_chain", { p_org: user.organization_id }),
  ]);
  const n = (x: unknown) => (x as { name?: string } | null)?.name ?? "";
  const valid = check(docs).filter((d: Row) => !d.expiry_date || d.expiry_date >= today);
  const chainRow = (chain.data as { ok: boolean; entries: number }[] | null)?.[0] ?? null;
  return {
    organization: check(org),
    generatedAt: new Date().toISOString(),
    generatedBy: `${user.full_name} <${user.email}>`,
    scopeLabel: supplierId ? check(sup)[0]?.name ?? "Supplier" : "All suppliers",
    plans: check(plans).map((p: Row) => {
      const s = p.suppliers as { name: string; country: string | null; fei_number: string | null };
      const pr = p.products as { name: string; fda_product_code: string | null; fsvp_pathway: string | null };
      const signer = p.signer as { full_name: string; email: string } | null;
      return {
        id: p.id, version: p.version, supplier_name: s.name, supplier_country: s.country, supplier_fei: s.fei_number, product_name: pr.name,
        fda_product_code: pr.fda_product_code, fsvp_pathway: pr.fsvp_pathway, intended_use: p.intended_use_json, hazard_analysis: p.hazard_analysis_json as HazardAnalysis,
        verification_type: p.verification_type, verification_frequency: p.verification_frequency, verification_justification: p.verification_justification,
        signed_by_name: signer?.full_name ?? null, signed_by_email: signer?.email ?? null, qi_signed_at: p.qi_signed_at, signature_hash: p.signature_hash,
        attestation: p.attestation, qi_credentials_snapshot: p.qi_credentials_snapshot, next_review_date: p.next_review_date,
      };
    }),
    evaluations: check(evals).map((e: Row) => ({ supplier_name: n(e.suppliers), product_name: n(e.products) || null, evaluation_date: e.evaluation_date, is_reevaluation: e.is_reevaluation, conclusion: e.conclusion, factors: e.factors_json, signed_by_name: (e.signer as { full_name: string } | null)?.full_name ?? null, qi_signed_at: e.qi_signed_at, signature_hash: e.signature_hash, next_due_date: e.next_due_date })),
    qiRoster: check(users).filter((u: Row) => u.role === "Qualified_Individual" || u.qi_designated).map((u: Row) => ({ full_name: u.full_name, email: u.email, role: u.role, credentials: u.qi_credentials ?? {} })),
    procedures: check(procs).map((p: Row) => ({ procedure_key: p.procedure_key, title: p.title, version: p.version, approved_at: p.approved_at, approved_by_name: (p.approver as unknown as { full_name: string } | null)?.full_name ?? null, body: p.body })),
    verifications: check(verifs).map((v: Row) => ({ supplier_name: n(v.suppliers), product_name: n(v.products) || null, activity_type: v.activity_type, performed_on: v.performed_on, performed_by: v.performed_by, result: v.result, auditor_name: v.auditor_name, auditor_independent: v.auditor_independent, auditor_no_conflict: v.auditor_no_conflict, qi_reviewed_at: v.qi_reviewed_at, notes: v.notes })),
    certificates: valid.map((d: Row) => ({ id: d.id, supplier_name: n(d.suppliers), title: d.title, doc_type: d.doc_type, issue_date: d.issue_date, expiry_date: d.expiry_date, certifying_body: d.certifying_body, file_url: d.file_url, mime_type: d.mime_type, confirmed_at: d.confirmed_at, language: d.language, has_english_translation: d.has_english_translation })),
    capas: check(capas).map((c: Row) => ({ title: c.title, supplier_name: n(c.suppliers), status: c.status, severity: c.severity, opened_at: c.opened_at, closed_at: c.closed_at, issue_description: c.issue_description, root_cause: c.root_cause, corrective_action: c.corrective_action, closure_verification: c.closure_verification, updates: ((c.capa_updates ?? []) as { created_at: string; update_type: string; body: string }[]).sort((a, b) => a.created_at.localeCompare(b.created_at)) })),
    suppliers: check(sup).map((s: Row) => ({ name: s.name, country: s.country, fei_number: s.fei_number, approval_status: s.approval_status, risk_score: s.risk_score, risk_tier: s.risk_tier, status: s.status })),
    auditChain: chainRow,
  };
}
