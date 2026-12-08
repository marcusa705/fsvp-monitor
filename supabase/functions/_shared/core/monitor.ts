/**
 * 24/7 regulatory monitor orchestration (runs in the `fsvp-monitor` Edge Function
 * on a cron, and from POST /api/monitor/run for a manual run).
 *
 * For every monitored supplier (not archived/hidden, FSVP required):
 *   1. query the FDA data source by every FEI we know (supplier, facilities,
 *      manufacturer FEIs on products), by firm name, for recalls, and for import
 *      alerts by FEI / country + product code — FEI lookups are cached per run;
 *   2. run the alert rules engine against already-stored events;
 *   3. store new events + alerts, apply side-effects, notify, recompute risk.
 * One failing source never aborts the run: errors are recorded per supplier and
 * the run ends `partial` (or `failed` if nothing could be checked).
 */
import type { FdaDataSource, FdaRecord } from "./fda-source.ts";
import { evaluateRecords, eventKey, severityAtLeast, type AlertDraft, type EventDraft, type RuleOutcome } from "./alert-rules.ts";
import { errorMessage, ok, type AppError, type Result } from "./result.ts";

export interface MonitorSupplier {
  id: string;
  name: string;
  country: string | null;
  fei_number: string | null;
  approval_status: string;
  last_checked_at: string | null;
  extraFeis: string[];
  productCodes: string[];
}

export interface SourceError {
  supplier: string;
  source: string;
  code: AppError["code"];
  message: string;
}

export interface MonitorRepo {
  listMonitoredSuppliers(orgId: string, supplierId?: string): Promise<Result<MonitorSupplier[]>>;
  existingEventKeys(orgId: string, supplierId: string): Promise<Result<Set<string>>>;
  insertEvents(orgId: string, events: EventDraft[]): Promise<Result<Map<string, string>>>;
  insertAlerts(orgId: string, alerts: (Omit<AlertDraft, "event_key"> & { event_id: string | null })[]): Promise<Result<number>>;
  patchSupplier(orgId: string, supplierId: string, patch: Record<string, unknown>): Promise<Result<void>>;
  notify(orgId: string, n: { title: string; body: string; severity: AlertDraft["severity"] }[]): Promise<Result<void>>;
  startRun(orgId: string, trigger: "cron" | "manual"): Promise<Result<string>>;
  finishRun(orgId: string, runId: string, s: MonitorSummary): Promise<Result<void>>;
  recomputeRisk(orgId: string, supplierId: string): Promise<Result<unknown>>;
}

export interface MonitorSummary {
  status: "succeeded" | "partial" | "failed";
  suppliers_checked: number;
  new_events: number;
  alerts_created: number;
  source_errors: (SourceError | { note: string })[];
}

export interface RunMonitorInput {
  orgId: string;
  repo: MonitorRepo;
  source: FdaDataSource;
  today: string;
  now: () => string;
  trigger: "cron" | "manual";
  supplierId?: string;
}

export async function runMonitorForOrg(i: RunMonitorInput): Promise<Result<MonitorSummary & { run_id: string }>> {
  const run = await i.repo.startRun(i.orgId, i.trigger);
  if (!run.ok) return run;
  const summary: MonitorSummary = { status: "succeeded", suppliers_checked: 0, new_events: 0, alerts_created: 0, source_errors: [] };
  const finish = async () => {
    const f = await i.repo.finishRun(i.orgId, run.value, summary);
    if (!f.ok) summary.source_errors.push({ note: `Could not record run result: ${f.error.message}` });
    return ok({ ...summary, run_id: run.value });
  };

  const list = await i.repo.listMonitoredSuppliers(i.orgId, i.supplierId);
  if (!list.ok) {
    summary.status = "failed";
    summary.source_errors.push({ supplier: "*", source: "database", code: list.error.code, message: list.error.message });
    return finish();
  }

  const feiCache = new Map<string, Promise<Awaited<ReturnType<FdaDataSource["byFei"]>>>>();
  let importAlertsUnavailable = false;
  let fullyFailed = 0;

  for (const s of list.value) {
    const records: FdaRecord[] = [];
    let errorsHere = 0;
    const note = (source: string, e: AppError) => {
      errorsHere++;
      summary.source_errors.push({ supplier: s.name, source, code: e.code, message: e.message });
    };

    const feis = [...new Set([s.fei_number, ...s.extraFeis].filter((x): x is string => !!x))];
    for (const fei of feis) {
      if (!feiCache.has(fei)) feiCache.set(fei, i.source.byFei(fei));
      const r = await feiCache.get(fei)!;
      if (!r.ok) { note(`fei ${fei}`, r.error); continue; }
      const tagged = fei === s.fei_number ? r.value : r.value.map((x) => ({ ...x, summary: `Facility / manufacturer FEI ${fei}: ${x.summary}` }));
      records.push(...tagged.map((x) => ({ ...x })));
    }
    const lookups: [string, () => ReturnType<FdaDataSource["byName"]>][] = [
      ["name_matches", () => i.source.byName({ name: s.name, country: s.country, fei: s.fei_number })],
      ["recalls", () => i.source.recalls({ name: s.name, country: s.country })],
    ];
    for (const [label, fn] of lookups) {
      try {
        const r = await fn();
        if (r.ok) records.push(...r.value); else note(label, r.error);
      } catch (e) {
        note(label, { code: "INTERNAL", message: errorMessage(e) });
      }
    }
    if (!importAlertsUnavailable) {
      const ia = await i.source.importAlerts({ feis, productCodes: s.productCodes, countries: s.country ? [s.country] : [] });
      if (ia.ok) records.push(...ia.value);
      else if (ia.error.code === "NOT_CONFIGURED") importAlertsUnavailable = true;
      else note("import_alerts", ia.error);
    }

    const existing = await i.repo.existingEventKeys(i.orgId, s.id);
    if (!existing.ok) { note("database", existing.error); fullyFailed++; continue; }

    const outcome: RuleOutcome = evaluateRecords({
      supplier: { id: s.id, approval_status: s.approval_status },
      records,
      existingEventKeys: existing.value,
      baseline: !s.last_checked_at,
      today: i.today,
    });

    let ids = new Map<string, string>();
    if (outcome.events.length) {
      const ins = await i.repo.insertEvents(i.orgId, outcome.events);
      if (!ins.ok) { note("database", ins.error); fullyFailed++; continue; }
      ids = ins.value;
      summary.new_events += ins.value.size;
    }
    if (outcome.alerts.length) {
      const rows = outcome.alerts.map(({ event_key, ...a }) => ({ ...a, event_id: event_key ? ids.get(event_key) ?? null : null }));
      const ins = await i.repo.insertAlerts(i.orgId, rows);
      if (!ins.ok) note("database", ins.error);
      else summary.alerts_created += ins.value;
      const important = outcome.alerts.filter((a) => severityAtLeast(a.severity, "high") && a.alert_type !== "reevaluation_required");
      if (important.length) {
        const worst = important.some((a) => a.severity === "critical") ? "critical" : "high";
        await i.repo.notify(i.orgId, [{
          title: `${s.name}: ${important.length} new FDA finding${important.length === 1 ? "" : "s"}`,
          body: important.slice(0, 3).map((a) => a.title).join(" · ") + (important.length > 3 ? ` · and ${important.length - 3} more` : ""),
          severity: worst,
        }]);
      }
    }
    const patch = await i.repo.patchSupplier(i.orgId, s.id, {
      ...outcome.supplierPatch,
      ...(outcome.supplierPatch.reevaluation_required ? { reevaluation_since: i.now() } : {}),
      last_checked_at: i.now(),
    });
    if (!patch.ok) note("database", patch.error);
    const risk = await i.repo.recomputeRisk(i.orgId, s.id);
    if (!risk.ok) note("risk", risk.error);

    summary.suppliers_checked++;
    if (errorsHere && !records.length && feis.length) fullyFailed++;
  }

  if (importAlertsUnavailable) {
    summary.source_errors.push({ note: "Import alerts have no FDA API: record checks manually on each supplier (Import alerts tile)" });
  }
  const hardErrors = summary.source_errors.filter((e) => "code" in e);
  summary.status = list.value.length > 0 && fullyFailed === list.value.length ? "failed" : hardErrors.length ? "partial" : "succeeded";
  return finish();
}

export { eventKey };
