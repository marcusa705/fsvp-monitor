import { describe, expect, it, vi } from "vitest";
import { LiveFdaDataSource, MockFdaDataSource, mapRecall, mapRefusal, createFdaDataSource } from "@core/fda-source.ts";
import { buildMockFixtures, SEED_FEI } from "@core/fda-fixtures.ts";
import { nameMatches, sameFirm, searchKey } from "@core/fda-matching.ts";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("name matching (Vettly 1 v15/v16 rules)", () => {
  it("requires every distinctive word, ignores legal forms and accents", () => {
    expect(nameMatches("Frantoio Colline Toscane S.r.l.", "FRANTOIO COLLINE TOSCANE SRL")).toBe(true);
    expect(nameMatches("Empacadora Aguacates del Valle S.A. de C.V.", "EMPACADORA AGUACATES DEL VALLE")).toBe(true);
    expect(nameMatches("KJ World Foods", "World Foods Ltd")).toBe(false);
    expect(nameMatches("Anatolia Dried Fruits A.Ş.", "ANATOLIA DRIED FRUITS AS")).toBe(true);
  });
  it("picks the most selective search word", () => {
    expect(searchKey("Mekong Delta Seafood JSC")).toBe("SEAFOOD");
  });
  it("sameFirm by FEI or same-country near-identical names", () => {
    expect(sameFirm({ name: "A", country: "VN", fei: "1" }, { name: "B", country: "PE", fei: "1" })).toBe(true);
    expect(sameFirm({ name: "Mekong Seafood", country: "VN", fei: null }, { name: "Mekong Seafood Processing", country: "VN", fei: "2" })).toBe(true);
    expect(sameFirm({ name: "Mekong Seafood", country: "VN", fei: null }, { name: "Mekong Seafood", country: "TH", fei: "2" })).toBe(false);
  });
});

describe("row mappers", () => {
  it("maps a Data Dashboard refusal row", () => {
    const r = mapRefusal({ ShipmentID: "SH1", RefusalDate: "2026-05-02", RefusalCharges: "SALMONELLA", FEINumber: 123456789, ProductCode: "28A--12", FirmName: "X" }, false);
    expect(r).toMatchObject({ source: "import_refusal", external_id: "SH1", event_date: "2026-05-02", classification: "Charges SALMONELLA", severity: "critical", matched_fei: "123456789" });
  });
  it("maps an openFDA recall (YYYYMMDD dates, always needs review)", () => {
    const r = mapRecall({ recall_number: "F-1-2026", recall_initiation_date: "20260315", classification: "Class I", recalling_firm: "ACME", status: "Ongoing" });
    expect(r).toMatchObject({ event_date: "2026-03-15", severity: "critical", needs_match_review: true, is_active: true });
  });
});

describe("live adapter (fetch mocked)", () => {
  it("queries the four Data Dashboard endpoints with Authorization headers and FEI filter", async () => {
    const f = vi.fn(async (url: string) => {
      if (url.endsWith("inspections_classifications")) return json(200, { result: [{ InspectionID: "I1", Classification: "OAI", InspectionEndDate: "2026-04-01" }] });
      return json(200, { result: [] });
    });
    const src = new LiveFdaDataSource({ ddUser: "u", ddKey: "k", fetchImpl: f as unknown as typeof fetch });
    const r = await src.byFei("3006781123");
    expect(r.ok && r.value[0]).toMatchObject({ source: "inspection", classification: "OAI", severity: "critical" });
    expect(f).toHaveBeenCalledTimes(4);
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["Authorization-User"]).toBe("u");
    expect(JSON.parse(init.body as string).filters).toEqual({ FEINumber: [3006781123] });
  });
  it("returns typed errors for rate limits, auth and bad JSON", async () => {
    const mk = (res: () => Response) => new LiveFdaDataSource({ ddUser: "u", ddKey: "k", fetchImpl: (async () => res()) as unknown as typeof fetch });
    expect(await mk(() => json(429, {})).byFei("1234567")).toMatchObject({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(await mk(() => json(403, {})).byFei("1234567")).toMatchObject({ ok: false, error: { code: "NOT_CONFIGURED" } });
    expect(await mk(() => new Response("<html>", { status: 200 })).byFei("1234567")).toMatchObject({ ok: false, error: { code: "UPSTREAM_BAD_RESPONSE" } });
    expect(await mk(() => json(200, { result: "nope" })).byFei("1234567")).toMatchObject({ ok: false, error: { code: "UPSTREAM_BAD_RESPONSE" } });
  });
  it("treats openFDA 404 as 'no recalls' and filters by name", async () => {
    const none = new LiveFdaDataSource({ ddUser: "u", ddKey: "k", fetchImpl: (async () => json(404, {})) as unknown as typeof fetch });
    expect(await none.recalls({ name: "Andes Grain Exporters", country: "PE" })).toEqual({ ok: true, value: [] });
    const some = new LiveFdaDataSource({ ddUser: "u", ddKey: "k", fetchImpl: (async () => json(200, { results: [
      { recall_number: "F-1", recalling_firm: "Andes Grain Exporters SAC", classification: "Class II", recall_initiation_date: "20260101" },
      { recall_number: "F-2", recalling_firm: "Andes Bakery", classification: "Class I", recall_initiation_date: "20260101" },
    ] })) as unknown as typeof fetch });
    const r = await some.recalls({ name: "Andes Grain Exporters S.A.C.", country: "PE" });
    expect(r.ok && r.value.map((x) => x.external_id)).toEqual(["F-1"]);
  });
  it("import alerts and registration are NOT_CONFIGURED in live mode (no public API)", async () => {
    const src = new LiveFdaDataSource({ ddUser: "u", ddKey: "k" });
    expect(await src.importAlerts({ feis: [], productCodes: [], countries: [] })).toMatchObject({ error: { code: "NOT_CONFIGURED" } });
  });
});

describe("mock adapter + factory", () => {
  const fx = buildMockFixtures("2026-12-08");
  it("returns the Mekong DWPE listing by FEI", async () => {
    const r = await new MockFdaDataSource(fx).importAlerts({ feis: [SEED_FEI.mekong], productCodes: [], countries: ["VN"] });
    expect(r.ok && r.value[0].external_id).toBe("IA-16-129:3009377412");
  });
  it("uses mock without keys, live with keys, mock when forced", () => {
    expect(createFdaDataSource({}, fx).live).toBe(false);
    expect(createFdaDataSource({ FDA_DD_USER: "u", FDA_DD_KEY: "k" }, fx).live).toBe(true);
    expect(createFdaDataSource({ FDA_DD_USER: "u", FDA_DD_KEY: "k", FDA_DATA_MODE: "mock" }, fx).live).toBe(false);
  });
});
