/**
 * Grade Certificate of Analysis values against product specifications
 * (Vettly 1 coa_results + item_specs). Pure; the API stores status + failures.
 */
export interface Spec {
  parameter: string;
  unit: string | null;
  kind: "range" | "max" | "min" | "equals" | "absent";
  min_value: number | null;
  max_value: number | null;
  expected: string | null;
  active: boolean;
}
export interface CoaValue {
  parameter: string;
  value: string | number | null;
  unit?: string | null;
}
export interface CoaFailure {
  parameter: string;
  value: string | number | null;
  requirement: string;
  reason: "out_of_spec" | "missing" | "not_numeric" | "unit_mismatch";
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const ABSENT = /^(absent|not detected|nd|negative|neg|<\s*lod|none detected|0\/25g)$/i;

export function requirementText(s: Spec): string {
  const u = s.unit ? ` ${s.unit}` : "";
  switch (s.kind) {
    case "range": return `${s.min_value}–${s.max_value}${u}`;
    case "max": return `≤ ${s.max_value}${u}`;
    case "min": return `≥ ${s.min_value}${u}`;
    case "equals": return `= ${s.expected ?? ""}`;
    case "absent": return "Absent / not detected";
  }
}

export function gradeCoa(values: CoaValue[], specs: Spec[]): { status: "pass" | "fail"; failures: CoaFailure[] } {
  const byParam = new Map(values.map((v) => [key(v.parameter), v]));
  const failures: CoaFailure[] = [];
  for (const s of specs.filter((x) => x.active)) {
    const v = byParam.get(key(s.parameter));
    const requirement = requirementText(s);
    if (!v || v.value === null || v.value === "") { failures.push({ parameter: s.parameter, value: null, requirement, reason: "missing" }); continue; }
    if (s.unit && v.unit && key(s.unit) !== key(v.unit)) { failures.push({ parameter: s.parameter, value: v.value, requirement, reason: "unit_mismatch" }); continue; }
    if (s.kind === "absent") {
      if (!ABSENT.test(String(v.value).trim())) failures.push({ parameter: s.parameter, value: v.value, requirement, reason: "out_of_spec" });
      continue;
    }
    if (s.kind === "equals") {
      if (key(String(v.value)) !== key(s.expected ?? "")) failures.push({ parameter: s.parameter, value: v.value, requirement, reason: "out_of_spec" });
      continue;
    }
    const raw = String(v.value).trim().replace(/^</, "");
    const n = Number(raw);
    if (!Number.isFinite(n)) { failures.push({ parameter: s.parameter, value: v.value, requirement, reason: "not_numeric" }); continue; }
    const tooLow = s.min_value !== null && (s.kind === "range" || s.kind === "min") && n < s.min_value;
    const tooHigh = s.max_value !== null && (s.kind === "range" || s.kind === "max") && n > s.max_value;
    if (tooLow || tooHigh) failures.push({ parameter: s.parameter, value: v.value, requirement, reason: "out_of_spec" });
  }
  return { status: failures.length ? "fail" : "pass", failures };
}
