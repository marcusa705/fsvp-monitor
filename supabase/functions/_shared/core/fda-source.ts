/**
 * FDA data integration layer.
 *
 *   interface FdaDataSource      — what the monitor needs, normalized
 *   LiveFdaDataSource            — FDA Data Dashboard API (inspections, 483 citations,
 *                                  compliance actions, import refusals) + openFDA food
 *                                  enforcement (recalls). Field names and request shape are
 *                                  the ones Vettly 1 runs in production.
 *   MockFdaDataSource            — deterministic fixtures (fda-fixtures.ts) for dev/tests.
 *   createFdaDataSource(env)     — picks live when FDA_DD_USER/FDA_DD_KEY are set.
 *
 * ASSUMPTIONS (flagged):
 *  * Import Alerts: FDA publishes no Import Alert API. Live mode returns NOT_CONFIGURED
 *    for importAlerts(); staff record import-alert checks manually (as in Vettly 1), and
 *    the mock shows how a feed would plug in.
 *  * Food Facility Registration status is not public (FURLS is registrant-only). Live mode
 *    returns NOT_CONFIGURED; status is recorded from the supplier's registration evidence.
 *  * Data Dashboard response rows live under `result` (Vettly 1 also accepts results/data).
 */
import type { AlertSeverity, FdaEventSource } from "./types.ts";
import { err, ok, type Result } from "./result.ts";
import { normalizeFdaDate } from "./dates.ts";
import { countryName, nameMatches, normName, searchKey, significantWords } from "./fda-matching.ts";

export interface FdaRecord {
  source: FdaEventSource;
  external_id: string;
  event_date: string | null;
  classification: string | null;
  summary: string;
  title: string;
  url: string | null;
  severity: AlertSeverity;
  needs_match_review: boolean;
  matched_fei: string | null;
  firm_name: string | null;
  country: string | null;
  product_code: string | null;
  is_active: boolean;
  details: Record<string, unknown>;
}

export interface ImportAlertQuery {
  feis: string[];
  productCodes: string[];
  countries: string[];
}

export interface FirmSearchHit {
  name: string;
  fei: string | null;
  city: string | null;
  country: string | null;
  address: string | null;
  inspections: number;
  refusals: number;
  recalls: number;
  last_activity: string | null;
}

export interface FdaDataSource {
  readonly name: string;
  readonly live: boolean;
  /** Inspections, 483 citations, compliance actions and import refusals filed under an FEI. */
  byFei(fei: string): Promise<Result<FdaRecord[]>>;
  /** Refusals / compliance actions filed under a firm NAME (+country); flagged for review. */
  byName(firm: { name: string; country: string | null; fei: string | null }): Promise<Result<FdaRecord[]>>;
  /** Recalls (openFDA) by recalling-firm name; always flagged for review. */
  recalls(firm: { name: string; country: string | null }): Promise<Result<FdaRecord[]>>;
  importAlerts(q: ImportAlertQuery): Promise<Result<FdaRecord[]>>;
  facilityRegistration(fei: string): Promise<Result<{ status: "Active" | "Expired" | "Not_Registered"; registration_number: string | null; renewed_on: string | null }>>;
  searchFirms(text: string, country: string | null): Promise<Result<FirmSearchHit[]>>;
}

// ---------------------------------------------------------------------------
// Pure row → record mappers (unit-tested against Data Dashboard / openFDA shapes)
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
const pick = (row: Row, keys: string[]): string | null => {
  for (const k of keys) {
    const v = row[k];
    if (v !== undefined && v !== null && v !== "") return String(v);
  }
  return null;
};
export const firmProfileUrl = (fei: string) => `https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=${encodeURIComponent(fei)}`;

async function shortHash(o: unknown): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(o)));
  return Array.from(new Uint8Array(buf)).slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const base = (r: Partial<FdaRecord>): FdaRecord => ({
  source: "inspection", external_id: "", event_date: null, classification: null, summary: "", title: "",
  url: null, severity: "low", needs_match_review: false, matched_fei: null, firm_name: null, country: null,
  product_code: null, is_active: true, details: {}, ...r,
});

export async function mapInspection(r: Row, fei: string): Promise<FdaRecord> {
  const cls = pick(r, ["Classification", "ClassificationCode"]);
  const severity: AlertSeverity = /OAI|Official/i.test(cls ?? "") ? "critical" : /VAI|Voluntary/i.test(cls ?? "") ? "medium" : "low";
  return base({
    source: "inspection", external_id: pick(r, ["InspectionID"]) ?? (await shortHash(r)),
    event_date: normalizeFdaDate(pick(r, ["InspectionEndDate"])), classification: cls,
    summary: [pick(r, ["ProjectArea"]), pick(r, ["ProductType"])].filter(Boolean).join(" - ") || "FDA inspection",
    title: `FDA inspection classified ${cls ?? "?"}`, url: pick(r, ["FirmProfile"]) ?? firmProfileUrl(fei), severity,
    matched_fei: fei, firm_name: pick(r, ["LegalName", "FirmName"]), country: pick(r, ["CountryCode"]), details: r,
  });
}

export async function mapCitation(r: Row, fei: string): Promise<FdaRecord> {
  return base({
    source: "citation",
    external_id: `${pick(r, ["InspectionID"]) ?? ""}-${pick(r, ["ActCFRNumber", "CitationID"]) ?? (await shortHash(r))}`,
    event_date: normalizeFdaDate(pick(r, ["InspectionEndDate"])), classification: pick(r, ["ActCFRNumber"]),
    summary: pick(r, ["ShortDescription", "LongDescription"]) ?? "483 citation", title: "Form FDA 483 citation",
    url: firmProfileUrl(fei), severity: "medium", matched_fei: fei, details: r,
  });
}

export async function mapComplianceAction(r: Row, fei: string | null, byName: boolean): Promise<FdaRecord> {
  const type = pick(r, ["ActionType"]) ?? "Compliance action";
  const isWl = /warning/i.test(type);
  const firm = pick(r, ["LegalName", "FirmName"]);
  const rowFei = pick(r, ["FEINumber"]) ?? fei;
  return base({
    source: isWl ? "warning_letter" : "compliance_action",
    external_id: pick(r, ["CaseInjunctionID", "ActionID"]) ?? (await shortHash(r)),
    event_date: normalizeFdaDate(pick(r, ["ActionTakenDate"])), classification: type,
    summary: byName ? `${firm} (FEI ${rowFei}) - ${pick(r, ["ProductType"]) ?? type}` : pick(r, ["ProductType", "CenterDescription"]) ?? type,
    title: `FDA ${type}${byName ? " (matched by name - confirm)" : ""}`,
    url: pick(r, ["FirmProfile"]) ?? (rowFei ? firmProfileUrl(rowFei) : null),
    severity: "critical", needs_match_review: byName, matched_fei: rowFei, firm_name: firm,
    country: pick(r, ["CountryCode"]), details: r,
  });
}

export function mapRefusal(r: Row, review: boolean): FdaRecord {
  const fei = pick(r, ["FEINumber"]);
  const charges = pick(r, ["RefusalCharges"]);
  return base({
    source: "import_refusal",
    external_id: pick(r, ["ShipmentID", "EntryLineNumber", "ShipmentLineID"]) ??
      `${pick(r, ["RefusalDate"])}-${pick(r, ["ProductCode"])}-${fei}`,
    event_date: normalizeFdaDate(pick(r, ["RefusalDate"])),
    classification: charges ? `Charges ${charges}` : null,
    summary: [
      review && pick(r, ["FirmName"]) ? `${pick(r, ["FirmName"])} (FEI ${fei})` : null,
      pick(r, ["ProductCodeDescription", "ProductCode"]),
      pick(r, ["FDASampleAnalysis"])?.trim() === "Yes" ? "FDA sampled" : null,
    ].filter(Boolean).join(" - ") || "Import refusal",
    title: review ? "FDA import refusal (matched by name - confirm)" : "FDA import refusal",
    url: pick(r, ["FirmProfile"]) ?? (fei ? firmProfileUrl(fei) : null),
    severity: review ? "high" : "critical", needs_match_review: review, matched_fei: fei,
    firm_name: pick(r, ["FirmName"]), country: pick(r, ["CountryCode"]), product_code: pick(r, ["ProductCode"]), details: r,
  });
}

export function mapRecall(r: Record<string, string>): FdaRecord {
  const cls = r.classification ?? null;
  return base({
    source: "recall", external_id: r.recall_number,
    event_date: normalizeFdaDate(r.recall_initiation_date), classification: cls,
    summary: `${r.recalling_firm}: ${(r.product_description ?? "").slice(0, 200)} - ${(r.reason_for_recall ?? "").slice(0, 200)}`,
    title: `${cls ?? ""} recall - confirm firm match`.trim(),
    url: "https://www.accessdata.fda.gov/scripts/ires/index.cfm",
    severity: cls === "Class I" ? "critical" : cls === "Class II" ? "high" : "medium",
    needs_match_review: true, firm_name: r.recalling_firm ?? null, country: r.country ?? null,
    is_active: (r.status ?? "").toLowerCase() !== "terminated", details: r as unknown as Row,
  });
}

// ---------------------------------------------------------------------------
// Live implementation
// ---------------------------------------------------------------------------
export interface LiveConfig {
  ddUser: string;
  ddKey: string;
  ddBase?: string;
  openFdaUrl?: string;
  openFdaApiKey?: string | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class LiveFdaDataSource implements FdaDataSource {
  readonly name = "fda-data-dashboard+openfda";
  readonly live = true;
  private readonly base: string;
  private readonly openFda: string;
  private readonly f: typeof fetch;

  constructor(private readonly cfg: LiveConfig) {
    this.base = cfg.ddBase ?? "https://api-datadashboard.fda.gov/v1";
    this.openFda = cfg.openFdaUrl ?? "https://api.fda.gov/food/enforcement.json";
    this.f = cfg.fetchImpl ?? fetch;
  }

  private async timed(url: string, init: RequestInit, ms = this.cfg.timeoutMs ?? 15000): Promise<Response> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
      return await this.f(url, { ...init, signal: ctl.signal });
    } finally {
      clearTimeout(t);
    }
  }

  private async dd(endpoint: string, filters: Record<string, unknown>, rows = 5000): Promise<Result<Row[]>> {
    let res: Response;
    try {
      res = await this.timed(`${this.base}/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization-User": this.cfg.ddUser, "Authorization-Key": this.cfg.ddKey },
        body: JSON.stringify({ start: 1, rows, sort: "", sortorder: "DESC", filters, columns: [] }),
      });
    } catch (e) {
      const timeout = e instanceof Error && e.name === "AbortError";
      return err("UPSTREAM_UNAVAILABLE", `FDA Data Dashboard ${endpoint} ${timeout ? "timed out" : "unreachable"}`);
    }
    if (res.status === 429) return err("RATE_LIMITED", `FDA Data Dashboard ${endpoint} rate limited`);
    if (res.status === 401 || res.status === 403) return err("NOT_CONFIGURED", "FDA Data Dashboard rejected the credentials");
    if (!res.ok) return err("UPSTREAM_UNAVAILABLE", `FDA Data Dashboard ${endpoint} HTTP ${res.status}`);
    let j: Record<string, unknown>;
    try {
      j = await res.json();
    } catch {
      return err("UPSTREAM_BAD_RESPONSE", `FDA Data Dashboard ${endpoint} returned invalid JSON`);
    }
    const rowsOut = (j.result ?? j.results ?? j.data ?? []) as unknown;
    if (!Array.isArray(rowsOut)) return err("UPSTREAM_BAD_RESPONSE", `FDA Data Dashboard ${endpoint}: unexpected response shape`);
    return ok(rowsOut as Row[]);
  }

  async byFei(fei: string): Promise<Result<FdaRecord[]>> {
    const n = Number(fei);
    const [ins, cit, ca, ir] = await Promise.all([
      this.dd("inspections_classifications", { FEINumber: [n] }),
      this.dd("inspections_citations", { FEINumber: [n] }),
      this.dd("compliance_actions", { FEINumber: [n] }),
      this.dd("import_refusals", { FEINumber: [n] }),
    ]);
    for (const r of [ins, cit, ca, ir]) if (!r.ok) return r;
    const out: FdaRecord[] = [];
    for (const r of (ins as { value: Row[] }).value) out.push(await mapInspection(r, fei));
    for (const r of (cit as { value: Row[] }).value) out.push(await mapCitation(r, fei));
    for (const r of (ca as { value: Row[] }).value) out.push(await mapComplianceAction(r, fei, false));
    for (const r of (ir as { value: Row[] }).value) out.push(mapRefusal(r, false));
    return ok(out);
  }

  async byName(firm: { name: string; country: string | null; fei: string | null }): Promise<Result<FdaRecord[]>> {
    const key = searchKey(firm.name);
    if (!key || !firm.country) return ok([]);
    const [ir, ca] = await Promise.all([
      this.dd("import_refusals", { FirmName: [key], CountryCode: [firm.country] }, 500),
      this.dd("compliance_actions", { LegalName: [key], CountryCode: [firm.country] }, 500),
    ]);
    if (!ir.ok) return ir;
    if (!ca.ok) return ca;
    const out: FdaRecord[] = [];
    for (const r of ir.value.filter((r) => nameMatches(firm.name, String(r.FirmName ?? "")))) {
      const same = !!firm.fei && String(r.FEINumber) === firm.fei;
      out.push(mapRefusal(r, !same));
    }
    for (const r of ca.value.filter((r) => nameMatches(firm.name, String(r.LegalName ?? "")))) {
      if (firm.fei && String(r.FEINumber) === firm.fei) continue; // already found by FEI
      out.push(await mapComplianceAction(r, null, true));
    }
    return ok(out);
  }

  async recalls(firm: { name: string; country: string | null }): Promise<Result<FdaRecord[]>> {
    const words = significantWords(firm.name).filter((w) => w.length > 2).slice(0, 3);
    if (!words.length) return ok([]);
    const q = `recalling_firm:"${words[0]}"` + (firm.country ? `+AND+country:"${countryName(firm.country)}"` : "");
    const key = this.cfg.openFdaApiKey ? `&api_key=${encodeURIComponent(this.cfg.openFdaApiKey)}` : "";
    let res: Response;
    try {
      res = await this.timed(`${this.openFda}?search=${encodeURIComponent(q).replace(/%2B/g, "+")}&limit=100${key}`, {});
    } catch {
      return err("UPSTREAM_UNAVAILABLE", "openFDA recalls unreachable");
    }
    if (res.status === 404) return ok([]); // openFDA: no matches
    if (res.status === 429) return err("RATE_LIMITED", "openFDA rate limited");
    if (!res.ok) return err("UPSTREAM_UNAVAILABLE", `openFDA HTTP ${res.status}`);
    const j = (await res.json().catch(() => null)) as { results?: Record<string, string>[] } | null;
    if (!j) return err("UPSTREAM_BAD_RESPONSE", "openFDA returned invalid JSON");
    return ok((j.results ?? []).filter((r) => nameMatches(firm.name, r.recalling_firm ?? "")).map(mapRecall));
  }

  importAlerts(_q: ImportAlertQuery): Promise<Result<FdaRecord[]>> {
    return Promise.resolve(err("NOT_CONFIGURED", "FDA publishes no Import Alert API; record import-alert checks manually or configure a feed adapter"));
  }

  facilityRegistration(_fei: string) {
    return Promise.resolve(err("NOT_CONFIGURED", "FDA food facility registration status is not publicly queryable") as Result<never>);
  }

  async searchFirms(text: string, country: string | null): Promise<Result<FirmSearchHit[]>> {
    const digits = text.replace(/\D/g, "");
    const feiSearch = /^[\d\s-]+$/.test(text.trim()) && digits.length >= 6;
    const key = feiSearch ? null : searchKey(text);
    if (!feiSearch && !key) return ok([]);
    const filters = feiSearch ? { FEINumber: [Number(digits)] } : { LegalName: [key], ...(country ? { CountryCode: [country] } : {}) };
    const [ins, ir] = await Promise.all([
      this.dd("inspections_classifications", filters, 500),
      this.dd("import_refusals", feiSearch ? filters : { FirmName: [key], ...(country ? { CountryCode: [country] } : {}) }, 500),
    ]);
    if (!ins.ok && !ir.ok) return ins;
    const firms = new Map<string, FirmSearchHit>();
    const add = (r: Row, nameField: string, kind: "inspections" | "refusals", dateField: string) => {
      const fei = r.FEINumber ? String(r.FEINumber) : null;
      const name = String(r[nameField] ?? "");
      if (!fei || (!feiSearch && !nameMatches(text, name))) return;
      const f = firms.get(fei) ?? {
        name, fei, city: pick(r, ["City"]), country: pick(r, ["CountryCode"]),
        address: [pick(r, ["AddressLine1"]), pick(r, ["City"])].filter(Boolean).join(", ") || null,
        inspections: 0, refusals: 0, recalls: 0, last_activity: null,
      };
      f[kind]++;
      const d = normalizeFdaDate(r[dateField]);
      if (d && (!f.last_activity || d > f.last_activity)) f.last_activity = d;
      firms.set(fei, f);
    };
    if (ins.ok) for (const r of ins.value) add(r, "LegalName", "inspections", "InspectionEndDate");
    if (ir.ok) for (const r of ir.value) add(r, "FirmName", "refusals", "RefusalDate");
    const typed = normName(text).replace(/\s+/g, " ").trim();
    return ok(
      [...firms.values()]
        .sort((a, b) => Number(normName(b.name).startsWith(typed)) - Number(normName(a.name).startsWith(typed)) ||
          b.inspections + b.refusals - (a.inspections + a.refusals))
        .slice(0, 25),
    );
  }
}

// ---------------------------------------------------------------------------
// Mock implementation
// ---------------------------------------------------------------------------
export interface MockFixtures {
  byFei: Record<string, FdaRecord[]>;
  byName: { match: string; country: string; records: FdaRecord[] }[];
  recalls: { match: string; records: FdaRecord[] }[];
  importAlerts: { feis: string[]; productCodePrefixes: string[]; countries: string[]; record: FdaRecord }[];
  registrations: Record<string, { status: "Active" | "Expired" | "Not_Registered"; registration_number: string | null; renewed_on: string | null }>;
  firms: FirmSearchHit[];
}

export class MockFdaDataSource implements FdaDataSource {
  readonly name = "mock";
  readonly live = false;
  constructor(private readonly fx: MockFixtures, private readonly failWith: Partial<Record<keyof FdaDataSource, Result<never>>> = {}) {}

  private fail<K extends keyof FdaDataSource>(k: K): Result<never> | undefined {
    return this.failWith[k];
  }
  async byFei(fei: string) {
    return this.fail("byFei") ?? ok((this.fx.byFei[fei] ?? []).map((r) => ({ ...r })));
  }
  async byName(firm: { name: string; country: string | null; fei: string | null }) {
    return this.fail("byName") ??
      ok(this.fx.byName.filter((m) => m.country === firm.country && nameMatches(firm.name, m.match)).flatMap((m) => m.records.map((r) => ({ ...r }))));
  }
  async recalls(firm: { name: string; country: string | null }) {
    return this.fail("recalls") ?? ok(this.fx.recalls.filter((m) => nameMatches(firm.name, m.match)).flatMap((m) => m.records.map((r) => ({ ...r }))));
  }
  async importAlerts(q: ImportAlertQuery) {
    const f = this.fail("importAlerts");
    if (f) return f;
    return ok(
      this.fx.importAlerts
        .filter((a) =>
          a.feis.some((x) => q.feis.includes(x)) ||
          (a.countries.some((c) => q.countries.includes(c)) && a.productCodePrefixes.some((p) => q.productCodes.some((code) => code.startsWith(p)))))
        .map((a) => ({
          ...a.record,
          // A listing by FEI is a confirmed match; a country+product listing is product-level.
          needs_match_review: false,
          matched_fei: a.feis.find((x) => q.feis.includes(x)) ?? null,
        })),
    );
  }
  async facilityRegistration(fei: string) {
    const f = this.fail("facilityRegistration");
    if (f) return f;
    const r = this.fx.registrations[fei];
    return r ? ok(r) : err("NOT_FOUND", `No registration fixture for FEI ${fei}`);
  }
  async searchFirms(text: string, country: string | null) {
    const digits = text.replace(/\D/g, "");
    return ok(this.fx.firms.filter((f) => (digits.length >= 6 ? f.fei === digits : nameMatches(text, f.name)) && (!country || f.country === country)));
  }
}

export function createFdaDataSource(env: { FDA_DD_USER?: string; FDA_DD_KEY?: string; OPENFDA_API_KEY?: string; FDA_DATA_MODE?: string }, fixtures: MockFixtures): FdaDataSource {
  if (env.FDA_DATA_MODE !== "mock" && env.FDA_DD_USER && env.FDA_DD_KEY) {
    return new LiveFdaDataSource({ ddUser: env.FDA_DD_USER, ddKey: env.FDA_DD_KEY, openFdaApiKey: env.OPENFDA_API_KEY ?? null });
  }
  return new MockFdaDataSource(fixtures);
}
