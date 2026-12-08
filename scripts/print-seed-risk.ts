/** Dev helper: compute risk for every seeded supplier with the real algorithm and print SQL for seed.sql. */
import { pool, pgRiskRepo, today } from "../tests/integration/helpers.ts";
import { evaluateRiskContext } from "@core/risk-service.ts";

const c = await pool.connect();
const q = (sql: string, p?: unknown[]) => c.query(sql, p);
const sups = (await q("select organization_id, id, name from suppliers order by organization_id, name")).rows;
for (const s of sups) {
  const ctx = await pgRiskRepo(q).loadRiskContext(s.organization_id, s.id, today());
  if (!ctx.ok) throw new Error(ctx.error.message);
  const r = evaluateRiskContext(ctx.value, today());
  console.log(`-- ${s.name}: ${r.breakdown.score} ${r.breakdown.tier} ${r.status} (${r.reasons.join("; ")})`);
}
c.release();
await pool.end();
