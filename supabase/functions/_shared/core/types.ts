/** Domain types shared by the web app and the Edge Functions. Mirrors the SQL enums. */

export type UserRole = "Admin" | "Qualified_Individual" | "Viewer";
export type RiskTier = "Low" | "Medium" | "High" | "Critical";
export type SupplierStatus = "Compliant" | "Action_Required" | "High_Risk" | "Pending";
export type ApprovalStatus = "pending" | "approved" | "conditional" | "watch" | "hold" | "not_required";
export type FdaRegStatus = "Active" | "Expired" | "Not_Registered" | "Unverified";
export type AlertSeverity = "critical" | "high" | "medium" | "low";
export type AlertStatus = "open" | "acknowledged" | "resolved";

export const HAZARD_CATEGORIES = [
  "infant_formula", "seafood", "leafy_greens", "sprouts", "low_acid_canned", "acidified_foods",
  "fresh_cut_produce", "fresh_produce", "spices", "tree_nuts_peanuts", "dairy", "eggs",
  "dried_fruits", "grains_cereals", "honey_sweeteners", "beverages", "confectionery", "oils_fats", "other",
] as const;
export type HazardCategory = (typeof HAZARD_CATEGORIES)[number];

export const DOC_TYPES = [
  "fsvp_plan", "haccp_harpc_plan", "food_safety_plan", "third_party_audit", "gfsi_certificate",
  "coa", "lab_result", "fda_registration_verification", "letter_of_guarantee",
  "supplier_questionnaire", "specification", "corrective_action_evidence",
  "conflict_of_interest_statement", "small_supplier_assurance", "foreign_regulator_good_standing",
  "fda_process_filing", "other",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const GFSI_SCHEMES = ["SQF", "BRCGS", "FSSC_22000", "IFS", "GLOBALG_A_P", "PrimusGFS", "ISO_22000", "Other"] as const;
export type GfsiScheme = (typeof GFSI_SCHEMES)[number];

export const FDA_EVENT_SOURCES = [
  "inspection", "citation", "compliance_action", "import_refusal", "import_alert", "recall", "warning_letter",
] as const;
export type FdaEventSource = (typeof FDA_EVENT_SOURCES)[number];

export const FSVP_PATHWAYS = ["full", "exempt", "haccp", "customer_control", "small_supplier", "recognized_system"] as const;
export type FsvpPathway = (typeof FSVP_PATHWAYS)[number];

export const HAZARD_CONTROLLERS = [
  "supplier", "supplier_raw_material_supplier", "importer", "customer", "not_applicable",
] as const;
export type HazardController = (typeof HAZARD_CONTROLLERS)[number];

export type VerificationType = "onsite_audit" | "sampling_testing" | "records_review" | "other";
export type VerificationFrequency = "per_shipment" | "monthly" | "quarterly" | "semiannual" | "annual";

/** An FDA record tied to one of our suppliers (table fda_events). */
export interface FdaEvent {
  id?: string;
  supplier_id: string;
  source: FdaEventSource;
  external_id: string;
  event_date: string | null; // YYYY-MM-DD
  classification: string | null;
  summary: string | null;
  url?: string | null;
  needs_match_review?: boolean;
  match_rejected?: boolean;
  is_active?: boolean;
  first_seen_at?: string;
  matched_fei?: string | null;
  details?: Record<string, unknown>;
}

export interface SupplierLite {
  id: string;
  name: string;
  country: string | null;
  fei_number: string | null;
  approval_status: ApprovalStatus;
  import_alert_checked_at?: string | null;
  last_checked_at?: string | null;
  fda_reg_status?: FdaRegStatus;
  archived_at?: string | null;
  hidden_at?: string | null;
  reevaluation_required?: boolean;
}

export interface ProductLite {
  id: string;
  supplier_id: string;
  name: string;
  hazard_category: HazardCategory;
  is_rte: boolean;
  fda_product_code?: string | null;
  sahcodha?: boolean;
  link_status?: string;
  manufacturer_fei?: string | null;
}

export interface DocumentLite {
  id: string;
  supplier_id: string;
  product_id?: string | null;
  doc_type: DocType;
  status: "pending_review" | "active" | "rejected" | "superseded";
  issue_date: string | null;
  expiry_date: string | null;
  gfsi_scheme?: GfsiScheme | null;
  audit_grade?: string | null;
  audit_score?: number | null;
  certifying_body?: string | null;
  voided_at?: string | null;
}
