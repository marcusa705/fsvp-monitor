/**
 * FDA scorecard — six areas of a supplier's public FDA record (ported from Vettly 1
 * app.js `fdaTiles`, so scores match what users already know).
 *
 *   area             sources                          how it is checked
 *   Inspections      inspection                       by FEI (supplier, facilities, manufacturer FEIs)
 *   483 citations    citation                         by FEI
 *   Warning letters  warning_letter, compliance_action by FEI (+ name matches flagged for review)
 *   Import refusals  import_refusal                   by FEI and company name
 *   Import alerts    import_alert                     manual (FDA publishes no API)
 *   Recalls          recall                           by company name (openFDA)
 *
 * Tone per area: ok | warn | bad | none (not checked). Score starts at 100:
 * bad −35, warn −15, none −5 per area, floored at 0. >80 green, 70–80 yellow, <70 red.
 * "Recent" = within 3 years (or undated). Rejected name matches are ignored.
 */
import type { FdaEvent, FdaEventSource } from "./types.ts";
import { ageYears } from "./dates.ts";

export type Tone = "ok" | "warn" | "bad" | "none";
export type Band = "ok" | "warn" | "bad";
export type AreaKey = "inspection" | "citation" | "warning" | "refusal" | "alert" | "recall";

export interface AreaDef {
  key: AreaKey;
  label: string;
  sources: FdaEventSource[];
  how: "fei" | "fei+name" | "name" | "manual";
}

export const FDA_AREAS: readonly AreaDef[] = [
  { key: "inspection", label: "Inspections", sources: ["inspection"], how: "fei" },
  { key: "citation", label: "483 citations", sources: ["citation"], how: "fei" },
  { key: "warning", label: "Warning letters", sources: ["warning_letter", "compliance_action"], how: "fei" },
  { key: "refusal", label: "Import refusals", sources: ["import_refusal"], how: "fei+name" },
  { key: "alert", label: "Import alerts", sources: ["import_alert"], how: "manual" },
  { key: "recall", label: "Recalls", sources: ["recall"], how: "name" },
] as const;

export const TONE_COST: Record<Tone, number> = { bad: 35, warn: 15, none: 5, ok: 0 };

export interface AreaResult {
  key: AreaKey;
  label: string;
  how: AreaDef["how"];
  tone: Tone;
  count: number;
  recentCount: number;
  latestDate: string | null;
  latestClassification: string | null;
  needsReview: boolean;
}

export interface FdaScorecard {
  areas: AreaResult[];
  score: number; // 0–100, higher is better
  band: Band;
  verdict: string;
  feiCount: number;
}

const isRecent = (e: FdaEvent, today: string) => !e.event_date || ageYears(e.event_date, today) < 3;

export function areaTone(key: AreaKey, events: FdaEvent[], today: string): Exclude<Tone, "none"> {
  const recent = events.filter((e) => isRecent(e, today));
  switch (key) {
    case "inspection":
      if (recent.some((e) => /OAI|Official/i.test(e.classification ?? ""))) return "bad";
      if (recent.some((e) => /VAI|Voluntary/i.test(e.classification ?? ""))) return "warn";
      return "ok";
    case "citation":
      return recent.length ? "warn" : "ok";
    case "warning":
    case "refusal":
      return recent.length ? "bad" : events.length ? "warn" : "ok";
    case "alert": {
      const active = events.filter((e) => e.is_active !== false);
      if (!active.length) return events.length ? "warn" : "ok";
      return active.every((e) => e.needs_match_review) ? "warn" : "bad";
    }
    case "recall":
      if (recent.some((e) => /Class I$/i.test((e.classification ?? "").trim()))) return "bad";
      return recent.length ? "warn" : "ok";
  }
}

export const scoreBand = (score: number): Band => (score > 80 ? "ok" : score >= 70 ? "warn" : "bad");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * @param feiCount number of FEIs we can check by (supplier + facilities + manufacturer FEIs)
 * @param importAlertCheckedAt when a person last checked FDA import alerts for this supplier
 */
export function computeFdaScorecard(input: {
  events: FdaEvent[];
  feiCount: number;
  importAlertCheckedAt: string | null | undefined;
  today: string;
}): FdaScorecard {
  const events = input.events.filter((e) => !e.match_rejected);
  const areas: AreaResult[] = FDA_AREAS.map((a) => {
    const evs = events
      .filter((e) => a.sources.includes(e.source))
      .sort((x, y) => (y.event_date ?? "").localeCompare(x.event_date ?? ""));
    const notChecked = a.how === "fei" ? input.feiCount === 0 : a.how === "manual" ? !input.importAlertCheckedAt : false;
    const tone: Tone = notChecked && evs.length === 0 ? "none" : areaTone(a.key, evs, input.today);
    return {
      key: a.key,
      label: a.label,
      how: a.how,
      tone,
      count: evs.length,
      recentCount: evs.filter((e) => isRecent(e, input.today)).length,
      latestDate: evs[0]?.event_date ?? null,
      latestClassification: evs[0]?.classification ?? null,
      needsReview: evs.some((e) => e.needs_match_review),
    };
  });
  const score = Math.max(0, 100 - areas.reduce((n, a) => n + TONE_COST[a.tone], 0));
  const bad = areas.filter((a) => a.tone === "bad").length;
  const warn = areas.filter((a) => a.tone === "warn").length;
  const none = areas.filter((a) => a.tone === "none").length;
  const verdict = bad
    ? `Serious FDA history: ${plural(bad, "area")} with serious findings`
    : warn
      ? `Watch: ${plural(warn, "area")} to review`
      : none
        ? `Incomplete: ${plural(none, "area")} not checked yet`
        : "Clear: nothing of concern on file";
  return { areas, score, band: scoreBand(score), verdict, feiCount: input.feiCount };
}
