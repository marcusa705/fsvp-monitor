/**
 * Hazard analysis (21 CFR 1.504) and verification-activity rules (21 CFR 1.506).
 * Pure validation shared by the wizard UI, the API and tests.
 *
 * REGULATORY INTERPRETATION (flagged):
 *  * 1.506(d)(2): when a hazard requiring control is controlled by the foreign
 *    supplier and could cause SAHCODHA, the default verification is an onsite
 *    audit before importing and at least annually. Another activity may be used
 *    only with a written determination that it provides adequate assurance — we
 *    require ≥ 40 characters of justification in that case.
 *  * 1.506(d)(1)/(3): for non-SAHCODHA hazards controlled by the supplier, the
 *    importer chooses among onsite audit, sampling/testing, records review, or
 *    other appropriate activity, with a written justification (any length ≥ 20).
 *  * Hazards controlled by the importer or its customer follow 1.507 (no supplier
 *    verification; customer written assurance where applicable).
 *  * The 1–5 severity × likelihood matrix is a common industry convention, not an
 *    FDA-prescribed scale; ≥ 8 (or any SAHCODHA hazard) suggests "requires control".
 */
import type { HazardController, VerificationFrequency, VerificationType } from "./types.ts";

export const HAZARD_KINDS = ["biological", "chemical", "physical", "radiological"] as const;
export type HazardKind = (typeof HAZARD_KINDS)[number];
export const CHEMICAL_SUBTYPES = [
  "allergen", "pesticide", "mycotoxin", "heavy_metal", "drug_residue", "food_additive", "decomposition", "other",
] as const;

/** 1.504(c) factors the hazard evaluation must consider. */
export const EVALUATION_FACTORS = [
  ["formulation", "Formulation of the food"],
  ["facility_equipment", "Condition, function and design of the facility and equipment"],
  ["raw_materials", "Raw materials and other ingredients"],
  ["transport", "Transportation practices"],
  ["harvesting_processing", "Harvesting, raising, manufacturing, processing and packing procedures"],
  ["packaging_labeling", "Packaging and labeling activities"],
  ["storage_distribution", "Storage and distribution"],
  ["intended_use", "Intended or reasonably foreseeable use"],
  ["sanitation", "Sanitation, including employee hygiene"],
  ["other", "Any other relevant factors (e.g. weather, natural toxins)"],
] as const;

export interface Hazard {
  id: string;
  kind: HazardKind;
  chemical_subtype?: (typeof CHEMICAL_SUBTYPES)[number] | null;
  hazard: string;
  severity: number; // 1–5
  likelihood: number; // 1–5
  sahcodha: boolean;
  requires_control: boolean;
  controlled_by: HazardController;
  control_measure?: string | null;
  rationale: string;
}

export interface HazardAnalysis {
  hazards: Hazard[];
  factors_considered: string[];
  relied_on_party?: string | null; // another entity's analysis reviewed by the QI (1.504(d))
  notes?: string | null;
}

export interface IntendedUse {
  ready_to_eat: boolean;
  further_processing: boolean;
  kill_step_by: "none" | "importer" | "customer" | "consumer";
  consumers: "general" | "infants" | "immunocompromised" | "food_service";
  description: string;
}

export const riskRating = (h: Pick<Hazard, "severity" | "likelihood">) => h.severity * h.likelihood;
export const suggestsControl = (h: Pick<Hazard, "severity" | "likelihood" | "sahcodha">) => h.sahcodha || riskRating(h) >= 8;

export type FieldErrors = Record<string, string>;

export function validateHazardAnalysis(ha: HazardAnalysis): FieldErrors {
  const errors: FieldErrors = {};
  if (!Array.isArray(ha.hazards) || ha.hazards.length === 0) errors["hazards"] = "Evaluate at least one hazard";
  const kinds = new Set(ha.hazards?.map((h) => h.kind));
  for (const k of ["biological", "chemical", "physical"] as const) {
    if (!kinds.has(k)) errors[`kinds.${k}`] = `Consider ${k} hazards (add one, or a row stating none are reasonably foreseeable)`;
  }
  ha.hazards?.forEach((h, i) => {
    if (!h.hazard?.trim()) errors[`hazards.${i}.hazard`] = "Name the hazard";
    if (!(h.severity >= 1 && h.severity <= 5)) errors[`hazards.${i}.severity`] = "Severity 1–5";
    if (!(h.likelihood >= 1 && h.likelihood <= 5)) errors[`hazards.${i}.likelihood`] = "Likelihood 1–5";
    if (!h.rationale?.trim() || h.rationale.trim().length < 10) errors[`hazards.${i}.rationale`] = "Explain the determination (≥ 10 characters)";
    if (h.requires_control && h.controlled_by === "not_applicable") errors[`hazards.${i}.controlled_by`] = "Say who controls this hazard";
    if (!h.requires_control && h.sahcodha) errors[`hazards.${i}.requires_control`] = "A SAHCODHA hazard must require control";
    if (h.kind === "chemical" && !h.chemical_subtype) errors[`hazards.${i}.chemical_subtype`] = "Choose the chemical hazard type";
  });
  if (!ha.factors_considered?.length) errors["factors_considered"] = "Record which 1.504(c) factors were considered";
  return errors;
}

export interface VerificationGuidance {
  /** Activities the QI may choose. */
  allowed: VerificationType[];
  /** The regulatory default; choosing anything else needs a stronger justification. */
  defaultType: VerificationType | null;
  defaultFrequency: VerificationFrequency | null;
  requiresSupplierVerification: boolean;
  suggestedPathway: "full" | "customer_control";
  prompts: string[];
  minJustificationChars: number;
}

export function verificationGuidance(ha: HazardAnalysis): VerificationGuidance {
  const controlled = ha.hazards.filter((h) => h.requires_control);
  const bySupplier = controlled.filter((h) => h.controlled_by === "supplier" || h.controlled_by === "supplier_raw_material_supplier");
  const sahcodhaBySupplier = bySupplier.filter((h) => h.sahcodha);
  const all: VerificationType[] = ["onsite_audit", "sampling_testing", "records_review", "other"];

  if (sahcodhaBySupplier.length) {
    return {
      allowed: all,
      defaultType: "onsite_audit",
      defaultFrequency: "annual",
      requiresSupplierVerification: true,
      suggestedPathway: "full",
      minJustificationChars: 20,
      prompts: [
        `SAHCODHA hazard(s) controlled by the supplier: ${sahcodhaBySupplier.map((h) => h.hazard).join(", ")}.`,
        "21 CFR 1.506(d)(2): an onsite audit is required before first import and at least annually.",
        "Choosing another activity needs a written determination that it gives adequate assurance (≥ 40 characters).",
        "The audit must be done by a qualified auditor without conflicts of interest and consider applicable FDA regulations.",
      ],
    };
  }
  if (bySupplier.length) {
    return {
      allowed: all,
      defaultType: null,
      defaultFrequency: null,
      requiresSupplierVerification: true,
      suggestedPathway: "full",
      minJustificationChars: 20,
      prompts: [
        `Hazard(s) controlled by the supplier: ${bySupplier.map((h) => h.hazard).join(", ")}.`,
        "21 CFR 1.506(d)(1): choose onsite audit, sampling & testing, records review or another appropriate activity.",
        "Justify the choice and frequency from the hazard evaluation and the supplier's performance (1.506(d)(1)(ii)).",
      ],
    };
  }
  if (controlled.length) {
    return {
      allowed: ["records_review", "other"],
      defaultType: "records_review",
      defaultFrequency: "annual",
      requiresSupplierVerification: false,
      suggestedPathway: "customer_control",
      minJustificationChars: 20,
      prompts: [
        "Every hazard requiring control is controlled by you or your customer.",
        "21 CFR 1.507 applies: document how the hazard is controlled and keep the customer's written assurance where applicable.",
      ],
    };
  }
  return {
    allowed: ["records_review", "other"],
    defaultType: "records_review",
    defaultFrequency: "annual",
    requiresSupplierVerification: false,
    suggestedPathway: "full",
    minJustificationChars: 20,
    prompts: [
      "No hazard requiring control was identified. Supplier verification of controls is not required (1.506(a)),",
      "but keep the hazard evaluation and supplier evaluation current and review records periodically.",
    ],
  };
}

export function validateVerificationChoice(
  ha: HazardAnalysis,
  choice: { type: VerificationType | null; frequency: VerificationFrequency | null; justification: string | null },
): FieldErrors {
  const g = verificationGuidance(ha);
  const errors: FieldErrors = {};
  if (!choice.type) errors["verification_type"] = "Choose a verification activity";
  else if (!g.allowed.includes(choice.type)) errors["verification_type"] = "That activity does not fit this hazard profile";
  if (!choice.frequency) errors["verification_frequency"] = "Choose a frequency";
  const j = (choice.justification ?? "").trim();
  const deviatesFromDefault =
    g.defaultType === "onsite_audit" && g.requiresSupplierVerification && choice.type && choice.type !== "onsite_audit";
  const min = deviatesFromDefault ? 40 : g.minJustificationChars;
  if (j.length < min) {
    errors["verification_justification"] = deviatesFromDefault
      ? "SAHCODHA hazard: write a determination (≥ 40 characters) explaining why this activity gives adequate assurance instead of an annual onsite audit"
      : `Explain why this activity and frequency are appropriate (≥ ${min} characters)`;
  }
  return errors;
}

/** Days within which a completed verification keeps a plan "current". ASSUMPTION: per-shipment ⇒ 90 days. */
export const FREQUENCY_DAYS: Record<VerificationFrequency, number> = {
  per_shipment: 90,
  monthly: 31,
  quarterly: 92,
  semiannual: 183,
  annual: 366,
};
