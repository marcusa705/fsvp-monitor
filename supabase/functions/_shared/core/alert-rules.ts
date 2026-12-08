/**
 * Alert rules engine: turns FDA records found for a supplier into
 *   (1) new fda_events rows (deduplicated by source + external_id),
 *   (2) regulatory_alerts for the ones a person must look at,
 *   (3) supplier side-effects (watch status, re-evaluation flag).
 *
 * Rules (ordered; first match wins for alert type/severity):
 *   R1 import_alert listing the supplier's FEI (DWPE)         → critical  'import_alert'
 *   R2 import_alert by country + product code (no FEI)       → high      'import_alert_product'
 *   R3 warning letter                                         → critical  'warning_letter'
 *   R4 other compliance action (seizure, injunction…)         → critical  'compliance_action'
 *   R5 recall Class I / II / III                              → critical / high / medium 'recall'
 *   R6 inspection OAI                                         → critical  'inspection_oai'
 *   R7 inspection VAI                                         → medium    'inspection_vai'
 *   R8 Form 483 citation                                      → medium    'fda_citation'
 *   R9 import refusal (FEI match / name match)                → critical / high 'border_refusal'
 *   —  inspection NAI                                          → no alert (event kept)
 *
 * Noise control (Vettly 1 behaviour): on a supplier's FIRST check (baseline) only
 * medium+ findings from the last 3 years raise alerts; older history is stored
 * as events (it still feeds the scorecard) without alerting.
 * Name-matched records keep their severity but are flagged "confirm match" and
 * never trigger automatic status changes until a person confirms them.
 *
 * Side-effects of a NEW, CONFIRMED critical finding:
 *   * approved → watch (as Vettly 1), and
 *   * reevaluation_required = true + a 'reevaluation_required' alert
 *     (21 CFR 1.505(c): reevaluate when aware of new information about the factors).
 */
import type { AlertSeverity, FdaEventSource } from "./types.ts";
import type { FdaRecord } from "./fda-source.ts";
import { ageYears } from "./dates.ts";

export type AlertType =
  | "import_alert" | "import_alert_product" | "warning_letter" | "compliance_action" | "recall"
  | "inspection_oai" | "inspection_vai" | "fda_citation" | "border_refusal" | "registration_lapse"
  | "reevaluation_required";

export interface AlertDraft {
  supplier_id: string;
  alert_type: AlertType;
  fda_reference_id: string;
  title: string;
  summary: string;
  severity: AlertSeverity;
  source_url: string | null;
  event_date: string | null;
  match_basis: "fei" | "product_code" | "firm_name" | "internal";
  /** Key of the event this alert belongs to (source|external_id). */
  event_key: string | null;
}

export interface EventDraft {
  supplier_id: string;
  source: FdaEventSource;
  external_id: string;
  event_date: string | null;
  classification: string | null;
  summary: string;
  details: Record<string, unknown>;
  url: string | null;
  matched_fei: string | null;
  needs_match_review: boolean;
  is_active: boolean;
}

export interface RuleOutcome {
  events: EventDraft[];
  alerts: AlertDraft[];
  supplierPatch: { approval_status?: "watch"; reevaluation_required?: true; reevaluation_reason?: string };
}

export const eventKey = (source: string, externalId: string) => `${source}|${externalId}`;

const SEVERITY_RANK: Record<AlertSeverity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
export const severityAtLeast = (s: AlertSeverity, min: AlertSeverity) => SEVERITY_RANK[s] >= SEVERITY_RANK[min];

export function classify(r: FdaRecord): { type: AlertType; severity: AlertSeverity } | null {
  switch (r.source) {
    case "import_alert":
      return r.matched_fei ? { type: "import_alert", severity: "critical" } : { type: "import_alert_product", severity: "high" };
    case "warning_letter":
      return { type: "warning_letter", severity: "critical" };
    case "compliance_action":
      return { type: "compliance_action", severity: "critical" };
    case "recall": {
      const c = (r.classification ?? "").trim();
      return { type: "recall", severity: c === "Class I" ? "critical" : c === "Class II" ? "high" : "medium" };
    }
    case "inspection":
      if (/OAI|Official/i.test(r.classification ?? "")) return { type: "inspection_oai", severity: "critical" };
      if (/VAI|Voluntary/i.test(r.classification ?? "")) return { type: "inspection_vai", severity: "medium" };
      return null; // NAI: keep the event, no alert
    case "citation":
      return { type: "fda_citation", severity: "medium" };
    case "import_refusal":
      return { type: "border_refusal", severity: r.needs_match_review ? "high" : "critical" };
  }
}

export interface EvaluateInput {
  supplier: { id: string; approval_status: string };
  records: FdaRecord[];
  existingEventKeys: Set<string>;
  /** True when the supplier has never been checked before. */
  baseline: boolean;
  today: string;
}

export function evaluateRecords(i: EvaluateInput): RuleOutcome {
  const out: RuleOutcome = { events: [], alerts: [], supplierPatch: {} };
  const seen = new Set<string>();
  let confirmedCritical: AlertDraft | null = null;

  for (const r of i.records) {
    const key = eventKey(r.source, r.external_id);
    if (!r.external_id || i.existingEventKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.events.push({
      supplier_id: i.supplier.id, source: r.source, external_id: r.external_id, event_date: r.event_date,
      classification: r.classification, summary: r.summary, details: r.details, url: r.url,
      matched_fei: r.matched_fei, needs_match_review: r.needs_match_review, is_active: r.is_active,
    });

    const c = classify(r);
    if (!c) continue;
    const recent = ageYears(r.event_date, i.today) < 3;
    if (i.baseline && (!recent || c.severity === "low")) continue;
    if (r.source === "recall" && !r.is_active && !recent) continue;

    const alert: AlertDraft = {
      supplier_id: i.supplier.id,
      alert_type: c.type,
      fda_reference_id: r.external_id,
      title: `${r.title}${i.baseline ? " (history)" : ""}`,
      summary: r.summary,
      severity: c.severity,
      source_url: r.url,
      event_date: r.event_date,
      match_basis: r.needs_match_review ? "firm_name" : r.source === "import_alert" && !r.matched_fei ? "product_code" : "fei",
      event_key: key,
    };
    out.alerts.push(alert);
    if (c.severity === "critical" && !r.needs_match_review && recent && !confirmedCritical) confirmedCritical = alert;
  }

  if (confirmedCritical && !i.baseline) {
    if (i.supplier.approval_status === "approved") out.supplierPatch.approval_status = "watch";
    out.supplierPatch.reevaluation_required = true;
    out.supplierPatch.reevaluation_reason = confirmedCritical.title;
    out.alerts.push({
      supplier_id: i.supplier.id,
      alert_type: "reevaluation_required",
      fda_reference_id: `reeval:${confirmedCritical.fda_reference_id}`,
      title: `Re-evaluation required: ${confirmedCritical.title}`,
      summary: "New FDA information about this supplier. Re-evaluate the supplier and decide whether verification activities must change (21 CFR 1.505(c)).",
      severity: "critical",
      source_url: confirmedCritical.source_url,
      event_date: confirmedCritical.event_date,
      match_basis: "internal",
      event_key: null,
    });
  }
  return out;
}
