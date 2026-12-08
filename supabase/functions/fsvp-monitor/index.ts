/**
 * fsvp-monitor — 24/7 regulatory monitor (pg_cron daily 06:17 UTC, or POST by an Admin).
 * For every organization: cross-reference supplier FEIs, facility/manufacturer FEIs and
 * product codes against FDA data (live Data Dashboard + openFDA, or mock), run the alert
 * rules engine, store events/alerts, notify, recompute risk. One org failing never stops
 * the others; every run is recorded in monitor_runs.
 */
import { runMonitorForOrg } from "../_shared/core/monitor.ts";
import { createMonitorRepo } from "../_shared/core/supabase-repo.ts";
import { createFdaDataSource } from "../_shared/core/fda-source.ts";
import { buildMockFixtures } from "../_shared/core/fda-fixtures.ts";
import { errorMessage } from "../_shared/core/result.ts";
import { authorize, errorResponse, json, serviceClient, todayIso } from "../_shared/http.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return errorResponse({ code: "VALIDATION", message: "Use POST" });
  try {
    const db = serviceClient();
    const caller = await authorize(req, db);
    if ("code" in caller) return errorResponse(caller);
    const body = await req.json().catch(() => ({}));
    const source = createFdaDataSource({
      FDA_DD_USER: Deno.env.get("FDA_DD_USER"), FDA_DD_KEY: Deno.env.get("FDA_DD_KEY"),
      OPENFDA_API_KEY: Deno.env.get("OPENFDA_API_KEY"), FDA_DATA_MODE: Deno.env.get("FDA_DATA_MODE"),
    }, buildMockFixtures(todayIso()));
    const repo = createMonitorRepo(db, todayIso);

    let orgIds: string[];
    if (caller.kind === "admin") orgIds = [caller.organizationId];
    else {
      const { data, error } = await db.from("organizations").select("id");
      if (error) return errorResponse({ code: "INTERNAL", message: error.message });
      orgIds = (data ?? []).map((o) => o.id);
    }
    const results: Record<string, unknown> = {};
    for (const orgId of orgIds) {
      try {
        const r = await runMonitorForOrg({ orgId, repo, source, today: todayIso(), now: () => new Date().toISOString(), trigger: caller.kind === "cron" ? "cron" : "manual", supplierId: typeof body.supplier_id === "string" ? body.supplier_id : undefined });
        results[orgId] = r.ok ? r.value : { status: "failed", error: r.error };
      } catch (e) {
        console.error(JSON.stringify({ fn: "fsvp-monitor", orgId, error: errorMessage(e) }));
        results[orgId] = { status: "failed", error: { code: "INTERNAL", message: errorMessage(e) } };
      }
    }
    return json({ data: { source: source.name, live: source.live, organizations: results } });
  } catch (e) {
    console.error(JSON.stringify({ fn: "fsvp-monitor", fatal: errorMessage(e) }));
    return errorResponse({ code: "INTERNAL", message: "Monitor failed; see function logs" });
  }
});
