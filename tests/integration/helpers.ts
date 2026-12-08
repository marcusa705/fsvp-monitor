/**
 * Integration helpers: real PostgreSQL, real migrations, real RLS.
 * `asUser` runs statements exactly as Supabase's PostgREST would for a signed-in
 * user: role `authenticated` + request.jwt.claims carrying the user id.
 */
import pg from "pg";

export const ORG_A = "a0000000-0000-4000-8000-000000000001";
export const ORG_B = "b0000000-0000-4000-8000-000000000001";
export const U = {
  adminA: "a0000000-0000-4000-8000-0000000000a1",
  qiA: "a0000000-0000-4000-8000-0000000000a2",
  viewerA: "a0000000-0000-4000-8000-0000000000a3",
  adminB: "b0000000-0000-4000-8000-0000000000b1",
  qiB: "b0000000-0000-4000-8000-0000000000b2",
};
export const S = {
  frantoio: "11111111-0000-4000-8000-000000000001",
  mekong: "11111111-0000-4000-8000-000000000002",
  aguacates: "11111111-0000-4000-8000-000000000003",
  andes: "11111111-0000-4000-8000-000000000004",
  malabar: "11111111-0000-4000-8000-000000000005",
  anatolia: "11111111-0000-4000-8000-000000000006",
  salmones: "22222222-0000-4000-8000-000000000001",
};

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("Set TEST_DATABASE_URL and run `npm run test:integration` (it builds the database first)");
export const pool = new pg.Pool({ connectionString: url, max: 4 });

export type Q = (sql: string, params?: unknown[]) => Promise<pg.QueryResult>;

/** Each statement runs in its own savepoint so an expected refusal does not abort the test transaction. */
function savepointed(c: pg.PoolClient): Q {
  let n = 0;
  return async (sql, params) => {
    const sp = `sp_${++n}`;
    await c.query(`savepoint ${sp}`);
    try {
      const r = await c.query(sql, params);
      await c.query(`release savepoint ${sp}`);
      return r;
    } catch (e) {
      await c.query(`rollback to savepoint ${sp}`);
      throw e;
    }
  };
}

/** Run fn inside a transaction as the given user (or anon when uid is null); always rolled back. */
export async function asUser<T>(uid: string | null, fn: (q: Q) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${uid ? "authenticated" : "anon"}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(uid ? { sub: uid, role: "authenticated" } : { role: "anon" })]);
    return await fn(savepointed(c));
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}

/** Same, as the service role (Edge Functions / server jobs). */
export async function asService<T>(fn: (q: Q) => Promise<T>, commit = false): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role service_role");
    const r = await fn(savepointed(c));
    await c.query(commit ? "commit" : "rollback");
    return r;
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** Expect a statement to be refused; returns the SQLSTATE. */
export async function sqlError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { code: string }).code;
  }
  throw new Error("Expected the statement to fail, but it succeeded");
}

export { pgRiskRepo } from "../../scripts/lib/pg-risk-repo.ts";

export const today = () => new Date().toISOString().slice(0, 10);
