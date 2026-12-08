import { describe, expect, it } from "vitest";
import { gradeCoa, type Spec } from "@core/coa.ts";
import { dueThreshold, planEscalations, escalationText } from "@core/expiry.ts";
import { can, whyNot, type Actor } from "@core/permissions.ts";
import { generateToken, isWellFormedToken, sha256Hex } from "@core/tokens.ts";
import { mostCautious, netsuiteAuthHeader, normalizeFei } from "@core/netsuite.ts";
import { fromPostgresError } from "@core/result.ts";

const spec = (s: Partial<Spec>): Spec => ({ parameter: "Moisture", unit: "%", kind: "max", min_value: null, max_value: 12, expected: null, active: true, ...s });

describe("COA grading", () => {
  it("passes in-spec values and fails out-of-spec, missing, absent-required, unit mismatches", () => {
    const specs = [spec({}), spec({ parameter: "Salmonella", unit: null, kind: "absent" }), spec({ parameter: "Saponin", unit: "%", kind: "range", min_value: 0, max_value: 0.1 }), spec({ parameter: "Lead", unit: "ppm", kind: "max", max_value: 0.1 })];
    expect(gradeCoa([{ parameter: "moisture", value: 11.2, unit: "%" }, { parameter: "Salmonella", value: "Not detected" }, { parameter: "Saponin", value: "<0.05", unit: "%" }, { parameter: "Lead", value: 0.02, unit: "ppm" }], specs).status).toBe("pass");
    const r = gradeCoa([{ parameter: "Moisture", value: 13 }, { parameter: "Salmonella", value: "Positive" }, { parameter: "Lead", value: 0.02, unit: "ppb" }], specs);
    expect(r.failures.map((f) => [f.parameter, f.reason])).toEqual([["Moisture", "out_of_spec"], ["Salmonella", "out_of_spec"], ["Saponin", "missing"], ["Lead", "unit_mismatch"]]);
  });
  it("inactive specs are ignored", () => expect(gradeCoa([], [spec({ active: false })]).status).toBe("pass"));
});

describe("expiry escalation 60/30/7", () => {
  const doc = (expiry: string) => ({ id: expiry, organization_id: "o", supplier_id: "s", supplier_name: "S", title: "Cert", expiry_date: expiry });
  it("picks the tightest crossed threshold", () => {
    expect(dueThreshold("2027-03-01", "2026-12-08")).toBeNull();
    expect(dueThreshold("2027-01-30", "2026-12-08")).toBe(60);
    expect(dueThreshold("2026-12-30", "2026-12-08")).toBe(30);
    expect(dueThreshold("2026-12-10", "2026-12-08")).toBe(7);
    expect(dueThreshold("2026-11-01", "2026-12-08")).toBe(7);
  });
  it("sends each threshold once and never a stale wider one", () => {
    const docs = [doc("2026-12-30"), doc("2026-12-12"), doc("2027-01-20")];
    const sent = new Map([["2026-12-30", new Set([30])], ["2027-01-20", new Set<number>()], ["2026-12-12", new Set([30])]]);
    expect(planEscalations(docs, sent, "2026-12-08").map((e) => [e.doc.id, e.threshold])).toEqual([["2026-12-12", 7], ["2027-01-20", 60]]);
    expect(planEscalations([doc("2027-01-20")], new Map([["2027-01-20", new Set([30])]]), "2026-12-08")).toEqual([]);
  });
  it("short, plain notification text", () => {
    expect(escalationText({ doc: doc("2026-12-01"), daysLeft: -7 }).title).toBe("S: Cert expired 7 day(s) ago");
  });
});

describe("permissions", () => {
  const a = (o: Partial<Actor>): Actor => ({ role: "Viewer", qi_designated: false, qi_credentials: {}, ...o });
  it("viewers read only", () => {
    expect(can(a({}), "read")).toBe(true);
    expect(can(a({}), "edit_records")).toBe(false);
    expect(can(a({}), "sign_plan")).toBe(false);
  });
  it("only QIs with credentials sign; admins only when designated", () => {
    expect(can(a({ role: "Qualified_Individual", qi_credentials: { basis: "FSPCA FSVP" } }), "sign_plan")).toBe(true);
    expect(can(a({ role: "Qualified_Individual" }), "sign_plan")).toBe(false);
    expect(can(a({ role: "Admin", qi_credentials: { basis: "x" } }), "sign_plan")).toBe(false);
    expect(can(a({ role: "Admin", qi_designated: true, qi_credentials: { basis: "x" } }), "sign_plan")).toBe(true);
    expect(whyNot(a({ role: "Admin" }), "sign_plan")).toMatch(/designated as QI/);
  });
  it("only admins manage users", () => {
    expect(can(a({ role: "Qualified_Individual", qi_credentials: { basis: "x" } }), "manage_users")).toBe(false);
    expect(can(a({ role: "Admin" }), "manage_users")).toBe(true);
  });
});

describe("tokens, NetSuite helpers, error mapping", () => {
  it("tokens are 64 hex chars and hash deterministically", async () => {
    const t = generateToken();
    expect(isWellFormedToken(t)).toBe(true);
    expect(generateToken()).not.toBe(t);
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("NetSuite gets the most cautious status and clean FEIs", () => {
    expect(mostCautious(["approved", "watch", "pending"])).toBe("watch");
    expect(mostCautious(["approved", "hold"])).toBe("hold");
    expect(normalizeFei("FEI: 3012-845-571")).toBe("3012845571");
    expect(normalizeFei("12")).toBeNull();
  });
  it("NetSuite OAuth header is deterministic for fixed nonce/timestamp", async () => {
    const c = { account: "123_SB1", consumerKey: "ck", consumerSecret: "cs", tokenId: "tk", tokenSecret: "ts" };
    const h1 = await netsuiteAuthHeader("POST", "https://x.suitetalk.api.netsuite.com/services/rest/query/v1/suiteql?limit=10", c, "n", "1");
    const h2 = await netsuiteAuthHeader("POST", "https://x.suitetalk.api.netsuite.com/services/rest/query/v1/suiteql?limit=10", c, "n", "1");
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^OAuth realm="123_SB1", .*oauth_signature="/);
  });
  it("maps Postgres SQLSTATEs to typed errors", () => {
    expect(fromPostgresError({ code: "42501", message: "x" }).code).toBe("FORBIDDEN");
    expect(fromPostgresError({ code: "23514", message: "x" }).code).toBe("VALIDATION");
    expect(fromPostgresError({ code: "23503" }).code).toBe("VALIDATION");
    expect(fromPostgresError({ code: "55000", message: "x" }).code).toBe("CONFLICT");
    expect(fromPostgresError({ code: "XX000" }).code).toBe("INTERNAL");
  });
});
