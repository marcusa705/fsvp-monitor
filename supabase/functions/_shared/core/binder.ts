/**
 * FDA Inspection Binder ("Audit Readiness Mode").
 * FDA may request FSVP records with short notice (21 CFR 1.510(b): within 24 hours).
 * Compiles signed FSVP plans + hazard analyses, supplier evaluations, QI
 * credentials, written procedures, verification records, valid certificates
 * (original files) and CAPAs into an indexed ZIP — or one merged PDF — with a
 * SHA-256 manifest so the package's integrity can be shown later.
 */
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { PdfWriter, pdfSafe } from "./pdf-writer.ts";
import { err, ok, type Result } from "./result.ts";
import { sha256Hex } from "./tokens.ts";
import type { HazardAnalysis, IntendedUse } from "./hazard-analysis.ts";

export interface BinderPlan {
  id: string;
  version: number;
  supplier_name: string;
  supplier_country: string | null;
  supplier_fei: string | null;
  product_name: string;
  fda_product_code: string | null;
  fsvp_pathway: string | null;
  intended_use: Partial<IntendedUse>;
  hazard_analysis: HazardAnalysis;
  verification_type: string | null;
  verification_frequency: string | null;
  verification_justification: string | null;
  signed_by_name: string | null;
  signed_by_email: string | null;
  qi_signed_at: string | null;
  signature_hash: string | null;
  attestation: string | null;
  qi_credentials_snapshot: Record<string, unknown> | null;
  next_review_date: string | null;
}

export interface BinderData {
  organization: { name: string; fsvp_importer_fei: string | null; duns_number: string | null; address: string | null };
  generatedAt: string;
  generatedBy: string;
  scopeLabel: string; // "All suppliers" or a supplier name
  plans: BinderPlan[];
  evaluations: { supplier_name: string; product_name: string | null; evaluation_date: string; is_reevaluation: boolean; conclusion: string | null; factors: Record<string, unknown>; signed_by_name: string | null; qi_signed_at: string | null; signature_hash: string | null; next_due_date: string | null }[];
  qiRoster: { full_name: string; email: string; role: string; credentials: Record<string, unknown> }[];
  procedures: { procedure_key: string; title: string; version: number; approved_at: string | null; approved_by_name: string | null; body: string }[];
  verifications: { supplier_name: string; product_name: string | null; activity_type: string; performed_on: string | null; performed_by: string | null; result: string | null; auditor_name: string | null; auditor_independent: boolean | null; auditor_no_conflict: boolean | null; qi_reviewed_at: string | null; notes: string | null }[];
  certificates: { id: string; supplier_name: string; title: string; doc_type: string; issue_date: string | null; expiry_date: string | null; certifying_body: string | null; file_url: string; mime_type: string | null; confirmed_at: string | null; language: string; has_english_translation: boolean }[];
  capas: { title: string; supplier_name: string; status: string; severity: string; opened_at: string; closed_at: string | null; issue_description: string; root_cause: string | null; corrective_action: string | null; closure_verification: string | null; updates: { created_at: string; update_type: string; body: string }[] }[];
  suppliers: { name: string; country: string | null; fei_number: string | null; approval_status: string; risk_score: number | null; risk_tier: string | null; status: string }[];
  auditChain: { ok: boolean; entries: number } | null;
}

export type FileFetcher = (storagePath: string) => Promise<Result<Uint8Array>>;

export interface BinderOutput {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
  manifest: { path: string; sha256: string; bytes: number }[];
  warnings: string[];
}

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "item";
const label = (s: string | null | undefined) => (s ? s.replace(/_/g, " ") : "-");
const ext = (mime: string | null, path: string) => (mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : path.split(".").pop() ?? "bin");

async function planPdf(p: BinderPlan, footer: string): Promise<Uint8Array> {
  const w = await PdfWriter.create(`FSVP plan - ${p.supplier_name} - ${p.product_name}`, footer);
  w.title(`Foreign Supplier Verification Program - ${p.product_name}`, `${p.supplier_name}${p.supplier_country ? ` (${p.supplier_country})` : ""} · plan version ${p.version}`);
  w.heading("1. Food and intended use");
  w.kv([
    ["Supplier", p.supplier_name], ["Supplier FEI", p.supplier_fei], ["Food", p.product_name], ["FDA product code", p.fda_product_code],
    ["FSVP pathway", label(p.fsvp_pathway ?? "full")], ["Ready to eat", p.intended_use.ready_to_eat ? "Yes" : "No"],
    ["Further processing", p.intended_use.further_processing ? `Yes (kill step by ${label(p.intended_use.kill_step_by)})` : "No"],
    ["Consumers", label(p.intended_use.consumers ?? null)], ["Intended use", p.intended_use.description ?? null],
  ]);
  w.heading("2. Hazard analysis (21 CFR 1.504)");
  w.table(
    ["Hazard", "Type", "Sev", "Lik", "SAHCODHA", "Requires control", "Controlled by", "Rationale"],
    p.hazard_analysis.hazards.map((h) => [h.hazard, h.kind + (h.chemical_subtype ? ` (${h.chemical_subtype})` : ""), h.severity, h.likelihood, h.sahcodha ? "Yes" : "No", h.requires_control ? "Yes" : "No", label(h.controlled_by), h.rationale]),
    [16, 12, 5, 5, 8, 9, 12, 33],
  );
  if (p.hazard_analysis.factors_considered?.length) w.para(`Factors considered: ${p.hazard_analysis.factors_considered.map(label).join(", ")}`, { tone: "muted" });
  if (p.hazard_analysis.relied_on_party) w.para(`Analysis prepared by another entity and reviewed by the QI: ${p.hazard_analysis.relied_on_party}`, { tone: "muted" });
  w.heading("3. Supplier verification activity (21 CFR 1.506)");
  w.kv([["Activity", label(p.verification_type)], ["Frequency", label(p.verification_frequency)], ["Justification", p.verification_justification], ["Next review", p.next_review_date]]);
  w.heading("4. Qualified Individual sign-off");
  w.kv([
    ["Signed by", p.signed_by_name ? `${p.signed_by_name} <${p.signed_by_email}>` : "NOT SIGNED"], ["Signed at (UTC)", p.qi_signed_at],
    ["Attestation", p.attestation], ["QI qualification basis", (p.qi_credentials_snapshot?.basis as string) ?? null],
    ["Signature hash (SHA-256)", p.signature_hash],
  ]);
  w.para("The signature hash is computed over the plan content, signer and timestamp at signing; the signed plan cannot be edited afterwards (database-enforced).", { size: 8, tone: "muted" });
  return w.finish();
}

async function sectionPdf(title: string, footer: string, body: (w: PdfWriter) => void): Promise<Uint8Array> {
  const w = await PdfWriter.create(title, footer);
  body(w);
  return w.finish();
}

export async function buildInspectionBinder(data: BinderData, fetchFile: FileFetcher, format: "zip" | "pdf" = "zip"): Promise<Result<BinderOutput>> {
  try {
    const footer = `${data.organization.name} · FSVP records · generated ${data.generatedAt.slice(0, 16).replace("T", " ")} UTC`;
    const files: { path: string; bytes: Uint8Array; kind: "generated" | "original"; mime: string }[] = [];
    const warnings: string[] = [];
    const add = (path: string, bytes: Uint8Array, kind: "generated" | "original", mime = "application/pdf") => files.push({ path, bytes, kind, mime });

    add("01_Written_FSVP_Procedures.pdf", await sectionPdf("Written FSVP procedures", footer, (w) => {
      w.title("Written FSVP procedures (21 CFR 1.502)", `${data.procedures.length} approved procedure(s)`);
      if (!data.procedures.length) w.para("No approved written procedures on file.", { tone: "red" });
      for (const p of data.procedures) {
        w.heading(`${p.title} (v${p.version})`);
        w.kv([["Approved", p.approved_at ? `${p.approved_at.slice(0, 10)} by ${p.approved_by_name ?? "-"}` : "-"]]);
        w.para(p.body || "(no text)");
      }
    }), "generated");

    add("02_Qualified_Individuals.pdf", await sectionPdf("Qualified Individuals", footer, (w) => {
      w.title("Qualified Individuals (21 CFR 1.503)", "Qualifications of the people who performed or oversaw FSVP activities");
      for (const q of data.qiRoster) {
        w.heading(q.full_name);
        const c = q.credentials ?? {};
        w.kv([
          ["Email", q.email], ["Role", label(q.role)], ["Qualification basis", c.basis], ["Education", c.education], ["Training", c.training],
          ["Training date", c.training_date], ["Experience", c.experience], ["Languages", Array.isArray(c.languages) ? (c.languages as string[]).join(", ") : c.languages],
          ["Credential expires", c.credential_expires], ["Verified", c.verified_by ? `${c.verified_by} on ${c.verified_at ?? "-"}` : null],
        ]);
      }
      if (!data.qiRoster.length) w.para("No Qualified Individual on file.", { tone: "red" });
    }), "generated");

    if (!data.plans.length) warnings.push("No signed FSVP plans in scope");
    for (const p of data.plans) {
      add(`03_FSVP_Plans/${slug(p.supplier_name)}__${slug(p.product_name)}__v${p.version}.pdf`, await planPdf(p, footer), "generated");
    }

    add("04_Supplier_Evaluations.pdf", await sectionPdf("Supplier evaluations", footer, (w) => {
      w.title("Supplier evaluations and reevaluations (21 CFR 1.505)", `${data.evaluations.length} signed evaluation(s)`);
      for (const e of data.evaluations) {
        w.heading(`${e.supplier_name}${e.product_name ? ` - ${e.product_name}` : ""} · ${e.evaluation_date}${e.is_reevaluation ? " (reevaluation)" : ""}`);
        w.kv([
          ...Object.entries(e.factors ?? {}).map(([k, v]) => [label(k), v] as [string, unknown]),
          ["Conclusion", label(e.conclusion)], ["Signed by", e.signed_by_name], ["Signed at (UTC)", e.qi_signed_at], ["Next due", e.next_due_date], ["Signature hash", e.signature_hash],
        ], 170);
      }
    }), "generated");

    add("05_Verification_Activities.pdf", await sectionPdf("Verification activities", footer, (w) => {
      w.title("Supplier verification records (21 CFR 1.506)");
      w.table(["Supplier", "Food", "Activity", "Date", "Result", "Auditor / by", "Independent", "QI reviewed"],
        data.verifications.map((v) => [v.supplier_name, v.product_name, label(v.activity_type), v.performed_on, v.result, v.auditor_name ?? v.performed_by,
          v.auditor_independent === null ? "-" : v.auditor_independent && v.auditor_no_conflict ? "Yes" : "No", v.qi_reviewed_at?.slice(0, 10)]),
        [16, 14, 12, 10, 8, 16, 10, 12]);
    }), "generated");

    const certRows: unknown[][] = [];
    for (const c of data.certificates) {
      const path = `06_Certificates_and_Records/${slug(c.supplier_name)}/${slug(c.doc_type)}__${slug(c.title)}__${c.id.slice(0, 8)}.${ext(c.mime_type, c.file_url)}`;
      const f = await fetchFile(c.file_url);
      if (!f.ok) { warnings.push(`Could not include ${c.title}: ${f.error.message}`); certRows.push([c.supplier_name, c.title, label(c.doc_type), c.issue_date, c.expiry_date, "MISSING FILE"]); continue; }
      add(path, f.value, "original", c.mime_type ?? "application/octet-stream");
      certRows.push([c.supplier_name, c.title, label(c.doc_type), c.issue_date, c.expiry_date, c.has_english_translation ? c.language : `${c.language} (no English translation)`]);
    }

    add("07_Corrective_Actions.pdf", await sectionPdf("Corrective actions", footer, (w) => {
      w.title("Corrective actions (21 CFR 1.508)", `${data.capas.length} record(s)`);
      for (const c of data.capas) {
        w.heading(`${c.title} - ${c.supplier_name}`);
        w.kv([["Status", label(c.status)], ["Severity", c.severity], ["Opened", c.opened_at.slice(0, 10)], ["Closed", c.closed_at?.slice(0, 10)],
          ["Issue", c.issue_description], ["Root cause", c.root_cause], ["Corrective action", c.corrective_action], ["Effectiveness verification", c.closure_verification]]);
        for (const u of c.updates) w.para(`${u.created_at.slice(0, 10)} · ${label(u.update_type)}: ${u.body}`, { size: 8.5, indent: 12 });
      }
    }), "generated");

    add("08_Supplier_Risk_Summary.pdf", await sectionPdf("Supplier summary", footer, (w) => {
      w.title("Foreign supplier summary", data.scopeLabel);
      w.table(["Supplier", "Country", "FEI", "Approval", "Risk", "Compliance"],
        data.suppliers.map((s) => [s.name, s.country, s.fei_number, label(s.approval_status), s.risk_score === null ? "-" : `${s.risk_score} (${s.risk_tier})`, label(s.status)]),
        [30, 8, 13, 14, 15, 20]);
    }), "generated");

    // Hash every file, then write the index (which lists those hashes) first.
    const manifest = await Promise.all(files.map(async (f) => ({ path: f.path, sha256: await sha256Hex(f.bytes), bytes: f.bytes.byteLength })));
    const index = await sectionPdf("Index", footer, (w) => {
      w.title(`FDA FSVP Inspection Binder - ${data.organization.name}`, `Scope: ${data.scopeLabel} · generated ${data.generatedAt} by ${data.generatedBy}`);
      w.kv([["FSVP importer", data.organization.name], ["Importer FEI", data.organization.fsvp_importer_fei], ["DUNS", data.organization.duns_number], ["Address", data.organization.address],
        ["Audit trail", data.auditChain ? `${data.auditChain.entries} entries, hash chain ${data.auditChain.ok ? "verified intact" : "BROKEN - investigate"}` : "not checked"]]);
      w.heading("Contents");
      w.table(["#", "File", "SHA-256 (first 16)"], manifest.map((m, i) => [i + 1, m.path, m.sha256.slice(0, 16)]), [5, 70, 25]);
      if (certRows.length) { w.heading("Certificates and records included"); w.table(["Supplier", "Title", "Type", "Issued", "Expires", "Language"], certRows, [20, 26, 16, 12, 12, 14]); }
      if (warnings.length) { w.heading("Gaps"); for (const g of warnings) w.para(`• ${g}`, { tone: "amber" }); }
    });

    const stamp = data.generatedAt.slice(0, 10);
    const base = `FSVP_Inspection_Binder_${slug(data.organization.name)}_${slug(data.scopeLabel)}_${stamp}`;
    if (format === "pdf") {
      const merged = await PDFDocument.create();
      merged.setTitle(pdfSafe(base));
      for (const f of [{ path: "00_INDEX.pdf", bytes: index, kind: "generated" as const, mime: "application/pdf" }, ...files]) {
        if (f.mime !== "application/pdf") { warnings.push(`${f.path} is not a PDF and is only included in the ZIP export`); continue; }
        try {
          const src = await PDFDocument.load(f.bytes, { ignoreEncryption: true });
          const pages = await merged.copyPages(src, src.getPageIndices());
          pages.forEach((p) => merged.addPage(p));
        } catch {
          warnings.push(`${f.path} could not be merged (damaged or encrypted PDF); use the ZIP export`);
        }
      }
      const bytes = await merged.save();
      return ok({ bytes, filename: `${base}.pdf`, contentType: "application/pdf", manifest, warnings });
    }
    const zip = new JSZip();
    zip.file("00_INDEX.pdf", index);
    for (const f of files) zip.file(f.path, f.bytes);
    zip.file("manifest.json", JSON.stringify({ generated_at: data.generatedAt, generated_by: data.generatedBy, scope: data.scopeLabel, files: manifest, warnings }, null, 2));
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    return ok({ bytes, filename: `${base}.zip`, contentType: "application/zip", manifest, warnings });
  } catch (e) {
    return err("INTERNAL", `Could not build the inspection binder: ${e instanceof Error ? e.message : String(e)}`);
  }
}
