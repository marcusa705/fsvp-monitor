import { z } from "zod";
import { fail, parse, route } from "@/lib/api";
import { runMonitorForOrg } from "@core/monitor.ts";
import { fdaSource, monitorRepo, today } from "@/lib/services";

/** POST /api/monitor/run — on-demand FDA cross-reference for the caller's organization (Admin). */
export const POST = route("run_monitor", async (req, { user }) => {
  const { supplierId } = parse(z.object({ supplierId: z.string().uuid().optional() }), await req.json().catch(() => ({})));
  const r = await runMonitorForOrg({ orgId: user.organization_id, repo: monitorRepo(), source: fdaSource(), today: today(), now: () => new Date().toISOString(), trigger: "manual", supplierId });
  if (!r.ok) fail(r.error.code, r.error.message);
  return r.ok ? r.value : null;
});
