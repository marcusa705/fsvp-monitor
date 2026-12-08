import { describe, expect, it } from "vitest";
import { computeFdaScorecard, scoreBand } from "@core/fda-scorecard.ts";
import type { FdaEvent } from "@core/types.ts";

const ev = (e: Partial<FdaEvent>): FdaEvent => ({ supplier_id: "s", source: "inspection", external_id: crypto.randomUUID(), event_date: "2026-06-01", classification: null, summary: null, ...e });
const today = "2026-12-08";

describe("FDA scorecard (Vettly 1 parity)", () => {
  it("clear supplier with FEI and import-alert check scores 100", () => {
    const c = computeFdaScorecard({ events: [], feiCount: 1, importAlertCheckedAt: "2026-11-01", today });
    expect(c.score).toBe(100);
    expect(c.band).toBe("ok");
    expect(c.verdict).toMatch(/^Clear/);
  });

  it("no FEI and no import-alert check: 4 areas 'none' → 80 (yellow)", () => {
    const c = computeFdaScorecard({ events: [], feiCount: 0, importAlertCheckedAt: null, today });
    expect(c.areas.filter((a) => a.tone === "none").map((a) => a.key)).toEqual(["inspection", "citation", "warning", "alert"]);
    expect(c.score).toBe(80);
    expect(c.band).toBe("warn");
  });

  it("OAI + recent refusal → two bad areas = 30 (red)", () => {
    const c = computeFdaScorecard({
      events: [ev({ source: "inspection", classification: "OAI" }), ev({ source: "import_refusal" })],
      feiCount: 1, importAlertCheckedAt: "2026-01-01", today,
    });
    expect(c.score).toBe(30);
    expect(c.band).toBe("bad");
  });

  it("refusal older than 3 years is only 'warn'", () => {
    const c = computeFdaScorecard({ events: [ev({ source: "import_refusal", event_date: "2020-01-01" })], feiCount: 1, importAlertCheckedAt: "2026-01-01", today });
    expect(c.areas.find((a) => a.key === "refusal")!.tone).toBe("warn");
  });

  it("import alert pending review is 'warn'; removed listing is not 'bad'", () => {
    const pend = computeFdaScorecard({ events: [ev({ source: "import_alert", needs_match_review: true })], feiCount: 1, importAlertCheckedAt: null, today });
    expect(pend.areas.find((a) => a.key === "alert")!.tone).toBe("warn");
    const removed = computeFdaScorecard({ events: [ev({ source: "import_alert", is_active: false })], feiCount: 1, importAlertCheckedAt: null, today });
    expect(removed.areas.find((a) => a.key === "alert")!.tone).toBe("warn");
  });

  it("Class I recall is bad, Class II warn", () => {
    const c1 = computeFdaScorecard({ events: [ev({ source: "recall", classification: "Class I" })], feiCount: 1, importAlertCheckedAt: "x", today });
    const c2 = computeFdaScorecard({ events: [ev({ source: "recall", classification: "Class II" })], feiCount: 1, importAlertCheckedAt: "x", today });
    expect(c1.areas.find((a) => a.key === "recall")!.tone).toBe("bad");
    expect(c2.areas.find((a) => a.key === "recall")!.tone).toBe("warn");
  });

  it("bands: >80 green, 70–80 yellow, <70 red", () => {
    expect([81, 80, 70, 69].map(scoreBand)).toEqual(["ok", "warn", "warn", "bad"]);
  });
});
