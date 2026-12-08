import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { runMonitorForOrg, type MonitorRepo, type MonitorSupplier } from "@core/monitor.ts";
import { MockFdaDataSource } from "@core/fda-source.ts";
import { buildMockFixtures, SEED_FEI } from "@core/fda-fixtures.ts";
import { err, ok } from "@core/result.ts";
import { buildInspectionBinder, type BinderData } from "@core/binder.ts";
import { sha256Hex } from "@core/tokens.ts";

function memoryRepo(suppliers: MonitorSupplier[]) {
  const events: { key: string; supplier: string }[] = [];
  const alerts: { alert_type: string; supplier_id: string }[] = [];
  const patches: Record<string, unknown>[] = [];
  const runs: unknown[] = [];
  const repo: MonitorRepo = {
    listMonitoredSuppliers: async () => ok(suppliers),
    existingEventKeys: async (_o, s) => ok(new Set(events.filter((e) => e.supplier === s).map((e) => e.key))),
    insertEvents: async (_o, evs) => {
      const m = new Map<string, string>();
      evs.forEach((e, i) => { const key = `${e.source}|${e.external_id}`; events.push({ key, supplier: e.supplier_id }); m.set(key, `ev${i}`); });
      return ok(m);
    },
    insertAlerts: async (_o, a) => { alerts.push(...a); return ok(a.length); },
    patchSupplier: async (_o, id, p) => { patches.push({ id, ...p }); return ok(undefined); },
    notify: async () => ok(undefined),
    startRun: async () => ok("run1"),
    finishRun: async (_o, _r, s) => { runs.push(s); return ok(undefined); },
    recomputeRisk: async () => ok(null),
  };
  return { repo, events, alerts, patches, runs };
}

const sup = (o: Partial<MonitorSupplier>): MonitorSupplier => ({ id: "s", name: "X", country: "VN", fei_number: null, approval_status: "approved", last_checked_at: "2026-01-01", extraFeis: [], productCodes: [], ...o });

describe("monitor orchestration", () => {
  const fx = buildMockFixtures("2026-12-08");
  it("creates the DWPE alert + re-evaluation for Mekong and is idempotent on re-run", async () => {
    const m = memoryRepo([sup({ id: "mekong", name: "Mekong Delta Seafood JSC", fei_number: SEED_FEI.mekong })]);
    const run = () => runMonitorForOrg({ orgId: "o", repo: m.repo, source: new MockFdaDataSource(fx), today: "2026-12-08", now: () => "2026-12-08T06:00:00Z", trigger: "manual" });
    const r1 = await run();
    expect(r1.ok && r1.value).toMatchObject({ status: "succeeded", suppliers_checked: 1, new_events: 3 });
    expect(m.alerts.map((a) => a.alert_type).sort()).toEqual(["border_refusal", "border_refusal", "import_alert", "reevaluation_required"]);
    expect(m.patches[0]).toMatchObject({ approval_status: "watch", reevaluation_required: true });
    const r2 = await run();
    expect(r2.ok && r2.value.new_events).toBe(0);
    expect(m.alerts).toHaveLength(4);
  });

  it("one failing source makes the run partial, not failed", async () => {
    const m = memoryRepo([sup({ id: "a", name: "Andes Grain Exporters", country: "PE", fei_number: SEED_FEI.andes })]);
    const src = new MockFdaDataSource(fx, { recalls: err("UPSTREAM_UNAVAILABLE", "openFDA down") });
    const r = await runMonitorForOrg({ orgId: "o", repo: m.repo, source: src, today: "2026-12-08", now: () => "t", trigger: "cron" });
    expect(r.ok && r.value.status).toBe("partial");
    expect(r.ok && r.value.source_errors[0]).toMatchObject({ source: "recalls", code: "UPSTREAM_UNAVAILABLE" });
  });

  it("a database failure listing suppliers fails the run with a typed error", async () => {
    const m = memoryRepo([]);
    m.repo.listMonitoredSuppliers = async () => err("INTERNAL", "db down");
    const r = await runMonitorForOrg({ orgId: "o", repo: m.repo, source: new MockFdaDataSource(fx), today: "2026-12-08", now: () => "t", trigger: "cron" });
    expect(r.ok && r.value.status).toBe("failed");
  });
});

describe("inspection binder", () => {
  const data: BinderData = {
    organization: { name: "Harbor & Vine Imports LLC", fsvp_importer_fei: "3020011223", duns_number: "123456789", address: "Newark, NJ" },
    generatedAt: "2026-12-08T15:00:00.000Z", generatedBy: "qi@harborvine.test", scopeLabel: "All suppliers",
    plans: [{ id: "p", version: 1, supplier_name: "Frantoio Colline Toscane S.r.l.", supplier_country: "IT", supplier_fei: SEED_FEI.frantoio, product_name: "Extra virgin olive oil", fda_product_code: "26A--03", fsvp_pathway: "full",
      intended_use: { ready_to_eat: true, further_processing: false, kill_step_by: "none", consumers: "general", description: "Retail bottles" },
      hazard_analysis: { hazards: [{ id: "h", kind: "chemical", chemical_subtype: "other", hazard: "Adulteration with seed oils", severity: 2, likelihood: 2, sahcodha: false, requires_control: false, controlled_by: "not_applicable", rationale: "Economically motivated; verified by COA" }], factors_considered: ["raw_materials"] },
      verification_type: "records_review", verification_frequency: "annual", verification_justification: "Low risk; review COAs and BRCGS cert annually", signed_by_name: "Dana QI", signed_by_email: "qi@x", qi_signed_at: "2026-02-01T10:00:00Z", signature_hash: "ab".repeat(32), attestation: "I reviewed this plan.", qi_credentials_snapshot: { basis: "FSPCA FSVP" }, next_review_date: "2027-02-01" }],
    evaluations: [], qiRoster: [{ full_name: "Dana QI", email: "qi@x", role: "Qualified_Individual", credentials: { basis: "FSPCA FSVP" } }],
    procedures: [], verifications: [], capas: [], suppliers: [{ name: "Frantoio — Toscane", country: "IT", fei_number: "1", approval_status: "approved", risk_score: 7.3, risk_tier: "Low", status: "Compliant" }],
    certificates: [{ id: "c1234567-x", supplier_name: "Frantoio", title: "BRCGS certificate", doc_type: "gfsi_certificate", issue_date: "2026-01-01", expiry_date: "2027-01-01", certifying_body: "SGS", file_url: "org/sup/c.pdf", mime_type: "application/pdf", confirmed_at: "x", language: "Italian", has_english_translation: true },
      { id: "c2", supplier_name: "Frantoio", title: "Missing file", doc_type: "coa", issue_date: "2026-01-01", expiry_date: null, certifying_body: null, file_url: "org/sup/missing.pdf", mime_type: "application/pdf", confirmed_at: "x", language: "English", has_english_translation: true }],
    auditChain: { ok: true, entries: 42 },
  };
  const certPdf = async () => { const d = await PDFDocument.create(); d.addPage(); return d.save(); };
  const fetcher = async (p: string) => (p.endsWith("c.pdf") ? ok(await certPdf()) : err("NOT_FOUND", "object missing"));

  it("builds an indexed ZIP whose manifest hashes match the files, and reports gaps", async () => {
    const r = await buildInspectionBinder(data, fetcher, "zip");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const zip = await JSZip.loadAsync(r.value.bytes);
    const names = Object.keys(zip.files);
    expect(names).toContain("00_INDEX.pdf");
    expect(names.some((n) => n.startsWith("03_FSVP_Plans/Frantoio_Colline_Toscane_S_r_l__Extra_virgin_olive_oil__v1"))).toBe(true);
    expect(names.some((n) => n.startsWith("06_Certificates_and_Records/Frantoio/gfsi_certificate__BRCGS_certificate"))).toBe(true);
    const manifest = JSON.parse(await zip.file("manifest.json")!.async("string"));
    for (const m of manifest.files) expect(await sha256Hex(await zip.file(m.path)!.async("uint8array"))).toBe(m.sha256);
    expect(r.value.warnings).toEqual(["Could not include Missing file: object missing"]);
  });

  it("builds a single merged PDF", async () => {
    const r = await buildInspectionBinder(data, fetcher, "pdf");
    expect(r.ok && r.value.contentType).toBe("application/pdf");
    if (!r.ok) return;
    const pdf = await PDFDocument.load(r.value.bytes);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(9);
  });
});
