/** The demo seed is what the brief asked for, and its risk scores match the algorithm. */
import { afterAll, describe, expect, it } from "vitest";
import { ORG_A, pgRiskRepo, pool, today } from "./helpers.ts";
import { evaluateRiskContext } from "@core/risk-service.ts";

afterAll(() => pool.end());

describe("demo seed", () => {
  it("has 2 organizations and 6 suppliers in Org A incl. the four named ones", async () => {
    expect((await pool.query("select count(*)::int n from organizations")).rows[0].n).toBe(2);
    const s = (await pool.query("select name, country from suppliers where organization_id = $1", [ORG_A])).rows;
    expect(s).toHaveLength(6);
    expect(s.map((x) => x.country).sort()).toEqual(["IN", "IT", "MX", "PE", "TR", "VN"]);
  });
  it("has exactly 2 active FDA alerts in Org A and several documents expiring within 30 days", async () => {
    const a = await pool.query("select count(*)::int n from regulatory_alerts where organization_id = $1 and status <> 'resolved'", [ORG_A]);
    expect(a.rows[0].n).toBe(2);
    const d = await pool.query("select count(*)::int n from v_documents where organization_id = $1 and expiry_state in ('expiring_30','expiring_7')", [ORG_A]);
    expect(d.rows[0].n).toBeGreaterThanOrEqual(3);
  });
  it("mixed risk tiers, and every seeded score equals the scoring engine output", async () => {
    const rows = (await pool.query("select organization_id, id, name, risk_score::float8 score, risk_tier, status from suppliers")).rows;
    expect(new Set(rows.filter((r) => r.organization_id === ORG_A).map((r) => r.risk_tier))).toEqual(new Set(["Low", "Medium", "High", "Critical"]));
    const c = await pool.connect();
    try {
      for (const r of rows) {
        const ctx = await pgRiskRepo((s, p) => c.query(s, p)).loadRiskContext(r.organization_id, r.id, today());
        if (!ctx.ok) throw new Error(ctx.error.message);
        const out = evaluateRiskContext(ctx.value, today());
        expect({ name: r.name, score: out.breakdown.score, tier: out.breakdown.tier, status: out.status }).toEqual({ name: r.name, score: r.score, tier: r.risk_tier, status: r.status });
      }
    } finally {
      c.release();
    }
  });
});
