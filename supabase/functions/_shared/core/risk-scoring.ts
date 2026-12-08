/**
 * Supplier risk score ("RegiScore" equivalent) — deterministic, explainable, pure.
 *
 *   score (0–100, higher = riskier) = 100 × Σ weight_i × risk_i      (risk_i ∈ [0, 1])
 *
 *   component              weight  source of risk_i
 *   FDA enforcement         0.40   1 − (FDA scorecard / 100); see fda-scorecard.ts
 *   Product inherent risk   0.25   highest category risk of active products (+0.10 if RTE, SAHCODHA ≥ 0.80)
 *   Third-party audit       0.20   best valid audit/certificate on file (GFSI-benchmarked & grade)
 *   Document freshness      0.15   missing / expired / expiring required records
 *
 * Floors (applied after the weighted sum, shown as "overrides" in the breakdown):
 *   * confirmed, active Import Alert listing (DWPE)            → score ≥ 75 (Critical)
 *   * confirmed Warning Letter or OAI inspection within 3 yrs  → score ≥ 50 (High)
 *   * Food Facility Registration not active/expired            → score ≥ 50 (High)
 *
 * Tiers: [0,25) Low · [25,50) Medium · [50,75) High · [75,100] Critical.
 * Weights and tables are exported so the UI and README document the same numbers.
 * ASSUMPTION: category risks are a product-risk heuristic informed by FDA's
 * high-risk food designations and SAHCODHA guidance, not an FDA-published scale.
 */
import type { DocumentLite, FdaEvent, FdaRegStatus, GfsiScheme, HazardCategory, ProductLite, RiskTier } from "./types.ts";
import { computeFdaScorecard, type FdaScorecard } from "./fda-scorecard.ts";
import { ageYears, daysBetween } from "./dates.ts";

export const RISK_WEIGHTS = { enforcement: 0.4, product: 0.25, audit: 0.2, documents: 0.15 } as const;

export const TIER_THRESHOLDS: ReadonlyArray<[RiskTier, number]> = [
  ["Critical", 75],
  ["High", 50],
  ["Medium", 25],
  ["Low", 0],
];

export const CATEGORY_RISK: Record<HazardCategory, number> = {
  infant_formula: 1.0,
  sprouts: 0.95,
  seafood: 0.9,
  leafy_greens: 0.85,
  low_acid_canned: 0.85,
  fresh_cut_produce: 0.8,
  acidified_foods: 0.7,
  spices: 0.7,
  dairy: 0.7,
  eggs: 0.7,
  tree_nuts_peanuts: 0.6,
  fresh_produce: 0.55,
  honey_sweeteners: 0.45,
  dried_fruits: 0.45,
  beverages: 0.4,
  confectionery: 0.35,
  grains_cereals: 0.3,
  oils_fats: 0.25,
  other: 0.5,
};

export const GFSI_BENCHMARKED: ReadonlySet<GfsiScheme> = new Set(["SQF", "BRCGS", "FSSC_22000", "IFS", "GLOBALG_A_P", "PrimusGFS"]);

/** Required record groups for an FSVP-covered supplier; any listed type satisfies the group. */
export const REQUIRED_DOCUMENT_GROUPS: ReadonlyArray<{ key: string; label: string; types: DocumentLite["doc_type"][] }> = [
  { key: "food_safety_plan", label: "Supplier food safety / HACCP plan", types: ["food_safety_plan", "haccp_harpc_plan"] },
  { key: "audit", label: "Third-party audit or GFSI certificate", types: ["third_party_audit", "gfsi_certificate"] },
  { key: "registration", label: "FDA registration verification", types: ["fda_registration_verification"] },
  { key: "coa", label: "Certificate of Analysis / lab results", types: ["coa", "lab_result"] },
];

export const DOC_PENALTY = { missing: 0.2, expired: 0.25, expiringSoon: 0.05 } as const;

export interface RiskFactor {
  label: string;
  /** Contribution in score points (0–100 scale) after weighting. */
  points: number;
  detail?: string;
}

export interface RiskComponent {
  key: keyof typeof RISK_WEIGHTS;
  label: string;
  weight: number;
  risk: number; // 0–1
  points: number; // weight × risk × 100
  factors: RiskFactor[];
}

export interface RiskBreakdown {
  score: number;
  tier: RiskTier;
  weightedScore: number;
  components: RiskComponent[];
  overrides: { label: string; floor: number }[];
  fdaScorecard: FdaScorecard;
  computedAt: string;
  algorithmVersion: string;
}

export interface RiskInput {
  today: string; // YYYY-MM-DD
  events: FdaEvent[];
  feiCount: number;
  importAlertCheckedAt: string | null | undefined;
  fdaRegStatus: FdaRegStatus | undefined;
  products: ProductLite[];
  documents: DocumentLite[];
}

export const ALGORITHM_VERSION = "2026.12-1";

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export function tierFor(score: number): RiskTier {
  for (const [tier, min] of TIER_THRESHOLDS) if (score >= min) return tier;
  return "Low";
}

// ---------------------------------------------------------------------------
// Audit grade interpretation
// ---------------------------------------------------------------------------
/** Risk 0–1 for a VALID audit/certificate. Exported for unit tests. */
export function auditGradeRisk(scheme: GfsiScheme | null | undefined, grade: string | null | undefined, score: number | null | undefined): {
  risk: number;
  label: string;
} {
  const g = (grade ?? "").trim().toUpperCase();
  const benchmarked = !!scheme && GFSI_BENCHMARKED.has(scheme);
  if (!benchmarked) return { risk: 0.55, label: `Valid non-GFSI audit${scheme ? ` (${scheme.replace(/_/g, " ")})` : ""}` };

  const fromScore = (s: number) =>
    s >= 95 ? { risk: 0.05, q: "excellent" } : s >= 85 ? { risk: 0.15, q: "good" } : s >= 70 ? { risk: 0.3, q: "acceptable" } : { risk: 0.6, q: "poor" };

  let r: { risk: number; q: string } | null = null;
  if (scheme === "BRCGS" && g) {
    if (/^AA\+?$|^A\+$/.test(g)) r = { risk: 0.05, q: "excellent" };
    else if (/^(A|B\+|B)$/.test(g)) r = { risk: 0.15, q: "good" };
    else if (/^(C\+|C)$/.test(g)) r = { risk: 0.45, q: "low" };
    else if (/^D$/.test(g)) r = { risk: 0.6, q: "poor" };
  } else if (scheme === "SQF" && g) {
    if (/^E|EXCELLENT/.test(g)) r = { risk: 0.05, q: "excellent" };
    else if (/^G|GOOD/.test(g)) r = { risk: 0.15, q: "good" };
    else if (/^C|COMPLIES/.test(g)) r = { risk: 0.45, q: "complies" };
    else if (/^F|FAIL/.test(g)) r = { risk: 0.9, q: "failed" };
  } else if (scheme === "IFS" && g) {
    if (/HIGHER/.test(g)) r = { risk: 0.05, q: "higher level" };
    else if (/FOUNDATION/.test(g)) r = { risk: 0.2, q: "foundation level" };
  }
  if (!r && typeof score === "number" && Number.isFinite(score)) r = fromScore(score);
  if (!r) r = { risk: 0.2, q: "certified, grade not recorded" };
  return { risk: r.risk, label: `${scheme!.replace(/_/g, " ")} ${g || ""} (${r.q})`.replace(/\s+/g, " ").trim() };
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------
function enforcementComponent(card: FdaScorecard): RiskComponent {
  const risk = clamp01(1 - card.score / 100);
  const w = RISK_WEIGHTS.enforcement;
  const factors: RiskFactor[] = card.areas
    .filter((a) => a.tone !== "ok")
    .map((a) => ({
      label: `${a.label}: ${a.tone === "none" ? "not checked" : a.tone === "bad" ? "serious findings" : "to review"}`,
      points: round1(((a.tone === "bad" ? 35 : a.tone === "warn" ? 15 : 5) / 100) * w * 100),
      detail: a.count ? `${a.count} on file, ${a.recentCount} in last 3 years${a.needsReview ? " · includes name matches to confirm" : ""}` : undefined,
    }));
  return { key: "enforcement", label: "FDA enforcement history", weight: w, risk, points: round1(risk * w * 100), factors };
}

function productComponent(products: ProductLite[]): RiskComponent {
  const w = RISK_WEIGHTS.product;
  const active = products.filter((p) => p.link_status !== "archived");
  if (!active.length) {
    return {
      key: "product", label: "Product inherent risk", weight: w, risk: 0.5, points: round1(0.5 * w * 100),
      factors: [{ label: "No products linked yet (assumed medium)", points: round1(0.5 * w * 100) }],
    };
  }
  let worst = active[0];
  let worstRisk = -1;
  for (const p of active) {
    let r = CATEGORY_RISK[p.hazard_category] ?? CATEGORY_RISK.other;
    if (p.sahcodha) r = Math.max(r, 0.8);
    if (r > worstRisk) { worstRisk = r; worst = p; }
  }
  const factors: RiskFactor[] = [{
    label: `Highest-risk product: ${worst.name} (${worst.hazard_category.replace(/_/g, " ")})`,
    points: round1(worstRisk * w * 100),
    detail: worst.sahcodha ? "SAHCODHA hazard identified" : undefined,
  }];
  let risk = worstRisk;
  if (active.some((p) => p.is_rte)) {
    const before = risk;
    risk = clamp01(risk + 0.1);
    factors.push({ label: "Ready-to-eat product (no kill step after import)", points: round1((risk - before) * w * 100) });
  }
  return { key: "product", label: "Product inherent risk", weight: w, risk, points: round1(risk * w * 100), factors };
}

const usable = (d: DocumentLite) => d.status === "active" && !d.voided_at;
const notExpired = (d: DocumentLite, today: string) => !d.expiry_date || d.expiry_date >= today;

function auditComponent(docs: DocumentLite[], today: string): RiskComponent {
  const w = RISK_WEIGHTS.audit;
  const audits = docs.filter((d) => usable(d) && (d.doc_type === "third_party_audit" || d.doc_type === "gfsi_certificate"));
  const valid = audits.filter((d) => notExpired(d, today));
  let risk: number;
  let label: string;
  if (valid.length) {
    const graded = valid.map((d) => ({ d, ...auditGradeRisk(d.gfsi_scheme, d.audit_grade, d.audit_score) }));
    graded.sort((a, b) => a.risk - b.risk);
    risk = graded[0].risk;
    label = `Best valid audit: ${graded[0].label}`;
  } else if (audits.length) {
    risk = 0.8;
    label = "Audit/certificate on file but expired";
  } else {
    risk = 1;
    label = "No verified third-party audit or GFSI certificate";
  }
  return {
    key: "audit", label: "Third-party audit standing", weight: w, risk, points: round1(risk * w * 100),
    factors: [{ label, points: round1(risk * w * 100) }],
  };
}

function documentComponent(docs: DocumentLite[], today: string): RiskComponent {
  const w = RISK_WEIGHTS.documents;
  const factors: RiskFactor[] = [];
  let risk = 0;
  for (const g of REQUIRED_DOCUMENT_GROUPS) {
    const inGroup = docs.filter((d) => usable(d) && g.types.includes(d.doc_type));
    const pending = docs.some((d) => d.status === "pending_review" && !d.voided_at && g.types.includes(d.doc_type));
    if (!inGroup.length) {
      risk += DOC_PENALTY.missing;
      factors.push({ label: `Missing: ${g.label}`, points: round1(DOC_PENALTY.missing * w * 100), detail: pending ? "A copy is uploaded and waiting for review" : undefined });
      continue;
    }
    const valid = inGroup.filter((d) => notExpired(d, today));
    if (!valid.length) {
      risk += DOC_PENALTY.expired;
      factors.push({ label: `Expired: ${g.label}`, points: round1(DOC_PENALTY.expired * w * 100) });
      continue;
    }
    const latestExpiry = valid.map((d) => d.expiry_date).filter((x): x is string => !!x).sort().pop();
    if (latestExpiry && daysBetween(today, latestExpiry) <= 30 && valid.every((d) => d.expiry_date !== null)) {
      risk += DOC_PENALTY.expiringSoon;
      factors.push({ label: `Expiring within 30 days: ${g.label}`, points: round1(DOC_PENALTY.expiringSoon * w * 100), detail: `Expires ${latestExpiry}` });
    }
  }
  risk = clamp01(risk);
  return { key: "documents", label: "Document freshness", weight: w, risk, points: round1(risk * w * 100), factors };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
export function computeRiskScore(input: RiskInput): RiskBreakdown {
  const card = computeFdaScorecard({
    events: input.events,
    feiCount: input.feiCount,
    importAlertCheckedAt: input.importAlertCheckedAt,
    today: input.today,
  });
  const components = [
    enforcementComponent(card),
    productComponent(input.products),
    auditComponent(input.documents, input.today),
    documentComponent(input.documents, input.today),
  ];
  const weightedScore = round1(components.reduce((s, c) => s + c.risk * c.weight * 100, 0));

  const confirmed = input.events.filter((e) => !e.match_rejected && !e.needs_match_review);
  const overrides: { label: string; floor: number }[] = [];
  if (confirmed.some((e) => e.source === "import_alert" && e.is_active !== false)) {
    overrides.push({ label: "Listed on an active FDA Import Alert (detention without physical examination)", floor: 75 });
  }
  const recentSerious = confirmed.filter(
    (e) =>
      ageYears(e.event_date, input.today) < 3 &&
      (e.source === "warning_letter" || (e.source === "inspection" && /OAI|Official/i.test(e.classification ?? ""))),
  );
  if (recentSerious.length) overrides.push({ label: "Warning Letter or OAI inspection in the last 3 years", floor: 50 });
  if (input.fdaRegStatus === "Expired" || input.fdaRegStatus === "Not_Registered") {
    overrides.push({ label: "FDA Food Facility Registration is not active", floor: 50 });
  }

  const score = round1(Math.min(100, Math.max(weightedScore, ...overrides.map((o) => o.floor), 0)));
  return {
    score,
    tier: tierFor(score),
    weightedScore,
    components,
    overrides,
    fdaScorecard: card,
    computedAt: new Date().toISOString(),
    algorithmVersion: ALGORITHM_VERSION,
  };
}
