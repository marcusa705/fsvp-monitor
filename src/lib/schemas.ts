/** Request schemas (zod) shared by API routes and client forms. */
import { z } from "zod";
import { DOC_TYPES, FSVP_PATHWAYS, GFSI_SCHEMES, HAZARD_CATEGORIES, HAZARD_CONTROLLERS } from "@core/types.ts";
import { CHEMICAL_SUBTYPES, HAZARD_KINDS } from "@core/hazard-analysis.ts";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const opt = <T extends z.ZodType>(t: T) => t.nullable().optional().transform((v) => v ?? null);

export const supplierCreate = z.object({
  name: z.string().trim().min(2).max(200),
  country: z.string().regex(/^[A-Z]{2}$/, "Two-letter country code"),
  fei_number: opt(z.string().regex(/^\d{6,10}$/, "FEI is 6–10 digits")),
  duns_number: opt(z.string().regex(/^\d{9}$/, "DUNS is 9 digits")),
  address: opt(z.string().max(500)),
  supplier_type: z.enum(["manufacturer", "trader", "unknown"]).default("unknown"),
  contact_name: opt(z.string().max(200)),
  contact_email: opt(z.string().email()),
  source: z.enum(["manual", "fda_search"]).default("manual"),
});

export const supplierPatch = supplierCreate.partial().extend({
  approval_status: z.enum(["pending", "approved", "conditional", "watch", "hold", "not_required"]).optional(),
  fda_reg_status: z.enum(["Active", "Expired", "Not_Registered", "Unverified"]).optional(),
  notes: opt(z.string().max(5000)),
  archived: z.boolean().optional(),
});

export const productCreate = z.object({
  supplier_id: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  fda_product_code: opt(z.string().regex(/^\d{2}[A-Z][A-Z-][A-Z0-9-][A-Z0-9-]{2}$/, "FDA product code, e.g. 16J--17")),
  hs_code: opt(z.string().regex(/^\d{4}(\.?\d{2}){0,3}$/)),
  hazard_category: z.enum(HAZARD_CATEGORIES),
  is_rte: z.boolean(),
  intended_use: opt(z.string().max(500)),
  fsvp_pathway: z.enum(FSVP_PATHWAYS).default("full"),
  pathway_reason: opt(z.string().max(1000)),
});

export const hazardSchema = z.object({
  id: z.string(),
  kind: z.enum(HAZARD_KINDS),
  chemical_subtype: opt(z.enum(CHEMICAL_SUBTYPES)),
  hazard: z.string().trim().min(1),
  severity: z.number().int().min(1).max(5),
  likelihood: z.number().int().min(1).max(5),
  sahcodha: z.boolean(),
  requires_control: z.boolean(),
  controlled_by: z.enum(HAZARD_CONTROLLERS),
  control_measure: opt(z.string()),
  rationale: z.string(),
});

export const planDraft = z.object({
  supplier_id: z.string().uuid(),
  product_id: z.string().uuid(),
  intended_use: z.object({
    ready_to_eat: z.boolean(), further_processing: z.boolean(),
    kill_step_by: z.enum(["none", "importer", "customer", "consumer"]),
    consumers: z.enum(["general", "infants", "immunocompromised", "food_service"]),
    description: z.string().max(1000),
  }),
  hazard_analysis: z.object({ hazards: z.array(hazardSchema), factors_considered: z.array(z.string()), relied_on_party: opt(z.string()), notes: opt(z.string()) }),
  verification_type: opt(z.enum(["onsite_audit", "sampling_testing", "records_review", "other"])),
  verification_frequency: opt(z.enum(["per_shipment", "monthly", "quarterly", "semiannual", "annual"])),
  verification_justification: opt(z.string().max(4000)),
});

export const signBody = z.object({ attestation: z.string().trim().min(20, "Write an attestation of at least 20 characters") });

export const confirmDocument = z.object({
  title: z.string().trim().min(1),
  product_id: opt(z.string().uuid()),
  doc_type: z.enum(DOC_TYPES),
  issue_date: opt(date),
  expiry_date: opt(date),
  certifying_body: opt(z.string().max(200)),
  facility_name: opt(z.string().max(200)),
  audit_score: opt(z.number().min(0).max(100)),
  audit_grade: opt(z.string().max(40)),
  gfsi_scheme: opt(z.enum(GFSI_SCHEMES)),
  reference_no: opt(z.string().max(100)),
  language: opt(z.string().max(40)),
  has_english_translation: z.boolean(),
});

export const capaCreate = z.object({
  supplier_id: z.string().uuid(),
  alert_id: opt(z.string().uuid()),
  verification_id: opt(z.string().uuid()),
  title: z.string().trim().min(3).max(200),
  issue_description: z.string().trim().min(5),
  severity: z.enum(["minor", "major", "critical"]).default("major"),
  source_type: z.enum(["fda_finding", "lab_test", "certificate_expiry", "audit_gap", "verification_failure", "discrepancy", "other"]).default("other"),
  due_date: opt(date),
});

export const capaPatch = z.object({
  status: z.enum(["open", "in_progress", "pending_verification", "closed"]).optional(),
  containment: opt(z.string()), root_cause: opt(z.string()), corrective_action: opt(z.string()),
  preventive_action: opt(z.string()), supplier_cap: opt(z.string()), closure_verification: opt(z.string()),
  effectiveness_verified: z.boolean().nullable().optional(), due_date: opt(date),
}).partial();

export const uploadLink = z.object({
  supplier_id: z.string().uuid(),
  product_id: opt(z.string().uuid()),
  requested_doc_types: z.array(z.enum(DOC_TYPES)).min(1, "Choose at least one document type"),
  message: opt(z.string().max(1000)),
  days: z.number().int().min(1).max(30).default(14),
  max_uses: z.number().int().min(1).max(25).default(5),
});
