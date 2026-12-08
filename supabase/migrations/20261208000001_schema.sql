-- =============================================================================
-- Vettly 2 — FSVP compliance platform: core schema
-- -----------------------------------------------------------------------------
-- Design rules
--   * Every tenant-owned table carries organization_id (NOT NULL).
--   * Child rows reference parents with COMPOSITE foreign keys
--     (organization_id, parent_id) so a row can never point at another tenant's
--     data, even if application code has a bug.
--   * Date-relative states (expiring / expired / overdue) are computed in views,
--     never stored, so they cannot go stale.
--   * Compliance records are never deleted: they are voided (voided_at/by/reason)
--     or superseded, and every change is written to the hash-chained audit trail.
--   * The brief names users.org_id; we use organization_id everywhere.
-- Carried over from Vettly 1: facilities, FDA events with name-match review,
-- FSVP pathways, SAHCODHA flags, supplier evaluations & 3-year reevaluations,
-- auditor qualification checks, COA results vs specs, lot holds, supplier change
-- events, NetSuite sync runs, archive / hide.
-- =============================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
comment on schema private is 'Internal helpers. Not exposed through the Data API.';

-- ---------------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('Admin', 'Qualified_Individual', 'Viewer');

-- Computed compliance health shown in the roster (brief).
create type public.supplier_status as enum ('Compliant', 'Action_Required', 'High_Risk', 'Pending');

-- The FSVP approval decision (Vettly 1; pushed to NetSuite custentity_fsvp_status).
create type public.approval_status as enum ('pending', 'approved', 'conditional', 'watch', 'hold', 'not_required');

create type public.risk_tier as enum ('Low', 'Medium', 'High', 'Critical');

create type public.fda_reg_status as enum ('Active', 'Expired', 'Not_Registered', 'Unverified');

create type public.hazard_category as enum (
  'infant_formula', 'seafood', 'leafy_greens', 'sprouts', 'low_acid_canned',
  'acidified_foods', 'fresh_cut_produce', 'fresh_produce', 'spices',
  'tree_nuts_peanuts', 'dairy', 'eggs', 'dried_fruits', 'grains_cereals',
  'honey_sweeteners', 'beverages', 'confectionery', 'oils_fats', 'other'
);

-- 21 CFR 1.501–1.513 pathway each food follows (Vettly 1).
create type public.fsvp_pathway as enum (
  'full', 'exempt', 'haccp', 'customer_control', 'small_supplier', 'recognized_system'
);

create type public.hazard_controller as enum (
  'supplier', 'supplier_raw_material_supplier', 'importer', 'customer', 'not_applicable'
);

create type public.product_link_status as enum ('pending', 'approved', 'conditional', 'on_hold', 'archived');

create type public.doc_type as enum (
  'fsvp_plan', 'haccp_harpc_plan', 'food_safety_plan', 'third_party_audit',
  'gfsi_certificate', 'coa', 'lab_result', 'fda_registration_verification',
  'letter_of_guarantee', 'supplier_questionnaire', 'specification',
  'corrective_action_evidence', 'conflict_of_interest_statement',
  'small_supplier_assurance', 'foreign_regulator_good_standing',
  'fda_process_filing', 'other'
);

create type public.document_status as enum ('pending_review', 'active', 'rejected', 'superseded');

create type public.gfsi_scheme as enum (
  'SQF', 'BRCGS', 'FSSC_22000', 'IFS', 'GLOBALG_A_P', 'PrimusGFS', 'ISO_22000', 'Other'
);

create type public.plan_status as enum ('draft', 'signed', 'superseded');

create type public.verification_type as enum ('onsite_audit', 'sampling_testing', 'records_review', 'other');

create type public.verification_frequency as enum (
  'per_shipment', 'monthly', 'quarterly', 'semiannual', 'annual'
);

create type public.fda_event_source as enum (
  'inspection', 'citation', 'compliance_action', 'import_refusal',
  'import_alert', 'recall', 'warning_letter'
);

create type public.alert_type as enum (
  'import_alert', 'import_alert_product', 'warning_letter', 'compliance_action',
  'recall', 'inspection_oai', 'inspection_vai', 'fda_citation', 'border_refusal',
  'registration_lapse', 'document_expiry', 'verification_failure', 'reevaluation_required'
);

create type public.alert_severity as enum ('critical', 'high', 'medium', 'low');

create type public.alert_status as enum ('open', 'acknowledged', 'resolved');

create type public.capa_status as enum ('open', 'in_progress', 'pending_verification', 'closed');

-- ---------------------------------------------------------------------------
-- updated_at helper
-- ---------------------------------------------------------------------------
create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Tenancy root
-- ---------------------------------------------------------------------------
create table public.organizations (
  id                      uuid primary key default gen_random_uuid(),
  name                    text not null check (length(trim(name)) between 2 and 200),
  short_name              text,
  duns_number             text check (duns_number ~ '^\d{9}$'),
  fsvp_importer_fei       text check (fsvp_importer_fei ~ '^\d{7,10}$'),
  address                 text,
  -- 21 CFR 1.500: the FSVP importer is the U.S. owner or consignee at entry.
  us_owner_at_entry       boolean not null default true,
  compliance_email        text,
  netsuite_subsidiary_id  text,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

-- Profile row for every auth user. id = auth.users.id
create table public.users (
  id               uuid primary key,
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  full_name        text not null check (length(trim(full_name)) > 0),
  email            text not null,
  role             public.user_role not null default 'Viewer',
  -- An Admin who is also a trained QI (common in small importers, as in Vettly 1).
  -- Role 'Qualified_Individual' is always treated as designated.
  qi_designated    boolean not null default false,
  -- 21 CFR 1.503 qualifications. Shape validated in app (zod); 'basis' required before signing.
  -- {"basis":"FSPCA FSVP course","education":"...","training_date":"2024-03-02","experience":"...",
  --  "languages":["English","Portuguese"],"certificate_path":"...","credential_expires":"2027-03-02",
  --  "verified_by":"...","verified_at":"..."}
  qi_credentials   jsonb not null default '{}'::jsonb check (jsonb_typeof(qi_credentials) = 'object'),
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, email)
);
alter table public.users
  add constraint users_auth_fk foreign key (id) references auth.users (id) on delete cascade;

-- ---------------------------------------------------------------------------
-- Suppliers, facilities & products
-- ---------------------------------------------------------------------------
create table public.suppliers (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null references public.organizations (id) on delete cascade,
  name                     text not null check (length(trim(name)) between 2 and 200),
  country                  char(2) check (country ~ '^[A-Z]{2}$'),  -- ISO 3166-1 alpha-2
  address                  text,
  description              text,
  supplier_type            text not null default 'unknown' check (supplier_type in ('manufacturer', 'trader', 'unknown')),
  source                   text not null default 'manual' check (source in ('manual', 'netsuite', 'fda_search', 'import')),
  netsuite_vendor_id       text,
  netsuite_status_synced   public.approval_status,
  fei_number               text check (fei_number ~ '^\d{6,10}$'),
  fei_candidates           jsonb,            -- FDA-suggested FEIs; a person confirms, never auto-applied
  fei_candidates_at        timestamptz,
  duns_number              text check (duns_number ~ '^\d{9}$'),
  fda_registration_number  text,             -- Food Facility Registration (FFR) number
  fda_reg_status           public.fda_reg_status not null default 'Unverified',
  fda_reg_verified_at      timestamptz,
  ffr_renewed_on           date,
  us_agent_name            text,
  us_agent_email           text,
  us_agent_phone           text,
  fsvp_importer_name       text,             -- if a different FSVP importer of record applies (1.509)
  fsvp_importer_duns       text,
  exemption_basis          text,
  food_safety_controls     text,
  sourcing_notes           text,
  notes                    text,
  contact_name             text,
  contact_email            text,
  approval_status          public.approval_status not null default 'pending',
  approved_at              timestamptz,
  approved_by              uuid,
  -- Risk & compliance status are written ONLY by the server (service role); see guard trigger.
  risk_score               numeric(5, 2) check (risk_score between 0 and 100),
  risk_tier                public.risk_tier,
  risk_breakdown_json      jsonb,
  risk_computed_at         timestamptz,
  status                   public.supplier_status not null default 'Pending',
  -- Import alerts have no FDA API; a person checks and records it (Vettly 1).
  import_alert_checked_at  timestamptz,
  import_alert_checked_by  text,
  import_alert_note        text,
  last_checked_at          timestamptz,      -- last FDA monitor pass
  last_evaluation_date     date,
  next_evaluation_due      date,             -- 1.505(c): reevaluate at least every 3 years
  next_verification_due    date,
  reevaluation_required    boolean not null default false,
  reevaluation_reason      text,
  reevaluation_since       timestamptz,
  archived_at              timestamptz,      -- no longer bought from; history kept
  archived_by              text,
  hidden_at                timestamptz,      -- "deleted from view"; nothing erased
  hidden_by                text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (organization_id, id),
  constraint suppliers_approver_fk foreign key (organization_id, approved_by)
    references public.users (organization_id, id)
);
create unique index suppliers_org_fei_unique on public.suppliers (organization_id, fei_number)
  where fei_number is not null and hidden_at is null;
create unique index suppliers_org_netsuite_unique on public.suppliers (organization_id, netsuite_vendor_id)
  where netsuite_vendor_id is not null;

create table public.supplier_facilities (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  supplier_id      uuid not null,
  name             text not null,
  short_name       text,
  city             text,
  country          char(2) check (country ~ '^[A-Z]{2}$'),
  address          text,
  fei_number       text check (fei_number ~ '^\d{6,10}$'),
  ffr_number       text,
  ffr_status       text,
  ffr_renewed_on   date,
  notes            text,
  fda_locked       boolean not null default false,   -- came from FDA records; identity fields not edited by hand
  fda_source       text,
  archived_at      timestamptz,
  archived_by      text,
  created_by       text,
  created_at       timestamptz not null default now(),
  unique (organization_id, id),
  constraint facilities_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete cascade
);

-- A product is a food bought from one supplier (Vettly 1 "supplier_foods").
create table public.products (
  id                       uuid primary key default gen_random_uuid(),
  organization_id          uuid not null,
  supplier_id              uuid not null,
  name                     text not null check (length(trim(name)) > 0),
  sku                      text,
  description              text,
  -- FDA product code: industry(2) class(1) subclass(1) PIC(1) product(2), e.g. 16A--21
  fda_product_code         text check (fda_product_code ~ '^\d{2}[A-Z][A-Z\-][A-Z0-9\-][A-Z0-9\-]{2}$'),
  hs_code                  text check (hs_code ~ '^\d{4}(\.?\d{2}){0,3}$'),
  hazard_category          public.hazard_category not null default 'other',
  is_rte                   boolean not null default false,
  intended_use             text,
  allergens                text[] not null default '{}',
  ingredient_statement     text,
  sahcodha                 boolean not null default false,
  sahcodha_hazards         text,
  controlled_by            public.hazard_controller,
  fsvp_pathway             public.fsvp_pathway,
  pathway_section          text,
  pathway_reason           text,
  manufacturer_name        text,      -- when the supplier is a trader
  manufacturer_country     char(2),
  manufacturer_fei         text check (manufacturer_fei ~ '^\d{6,10}$'),
  cbp_fsvp_code            text,      -- FSVP identifier given to CBP at entry
  link_status              public.product_link_status not null default 'pending',
  hold_reason              text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, supplier_id, id),
  constraint products_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete cascade,
  constraint products_pathway_reason check (
    fsvp_pathway is null or fsvp_pathway = 'full' or pathway_reason is not null
  ),
  constraint products_hold_reason check (link_status <> 'on_hold' or hold_reason is not null)
);

-- Acceptance limits used to grade COA results (Vettly 1 "item_specs").
create table public.product_specs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  product_id       uuid not null,
  parameter        text not null,
  unit             text,
  kind             text not null check (kind in ('range', 'max', 'min', 'equals', 'absent')),
  min_value        numeric,
  max_value        numeric,
  expected         text,
  method           text,
  citation         text,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  constraint specs_product_fk foreign key (organization_id, product_id)
    references public.products (organization_id, id) on delete cascade,
  constraint specs_shape check (
    (kind = 'range' and min_value is not null and max_value is not null and min_value <= max_value)
    or (kind = 'max' and max_value is not null)
    or (kind = 'min' and min_value is not null)
    or (kind in ('equals', 'absent'))
  )
);

-- ---------------------------------------------------------------------------
-- Written FSVP procedures (pillar 1, 21 CFR 1.502), versioned
-- ---------------------------------------------------------------------------
create table public.organization_procedures (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  procedure_key    text not null check (procedure_key in (
                     'hazard_analysis', 'supplier_evaluation', 'supplier_approval',
                     'verification_activities', 'corrective_actions', 'reevaluation',
                     'importer_identification', 'recordkeeping')),
  title            text not null,
  body             text not null default '',
  version          integer not null default 1,
  status           text not null default 'draft' check (status in ('draft', 'approved', 'superseded')),
  approved_by      uuid,
  approved_at      timestamptz,
  review_due       date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, procedure_key, version),
  constraint procedures_approver_fk foreign key (organization_id, approved_by)
    references public.users (organization_id, id),
  constraint procedures_approved check (status = 'draft' or (approved_by is not null and approved_at is not null))
);
create unique index procedures_one_approved on public.organization_procedures (organization_id, procedure_key)
  where status = 'approved';

-- ---------------------------------------------------------------------------
-- FSVP plans (hazard analysis + verification design, QI-signed)
-- ---------------------------------------------------------------------------
create table public.fsvp_plans (
  id                          uuid primary key default gen_random_uuid(),
  organization_id             uuid not null,
  supplier_id                 uuid not null,
  product_id                  uuid not null,
  version                     integer not null default 1 check (version > 0),
  status                      public.plan_status not null default 'draft',
  intended_use_json           jsonb not null default '{}'::jsonb check (jsonb_typeof(intended_use_json) = 'object'),
  hazard_analysis_json        jsonb not null default '{"hazards":[]}'::jsonb check (jsonb_typeof(hazard_analysis_json) = 'object'),
  verification_frequency      public.verification_frequency,
  verification_type           public.verification_type,
  verification_justification  text,
  qi_signed_by                uuid,
  qi_signed_at                timestamptz,
  signature_hash              text,
  attestation                 text,
  qi_credentials_snapshot     jsonb,
  next_review_date            date,
  supersedes_plan_id          uuid references public.fsvp_plans (id),
  created_by                  uuid,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, supplier_id, product_id, version),
  constraint plans_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id) on delete restrict,
  constraint plans_signer_fk foreign key (organization_id, qi_signed_by)
    references public.users (organization_id, id),
  constraint plans_signature_consistency check (
    (status = 'draft' and qi_signed_by is null and qi_signed_at is null and signature_hash is null)
    or
    (status <> 'draft' and qi_signed_by is not null and qi_signed_at is not null and signature_hash is not null)
  )
);
create unique index fsvp_plans_one_signed_per_pair
  on public.fsvp_plans (organization_id, supplier_id, product_id) where status = 'signed';

-- ---------------------------------------------------------------------------
-- Supplier evaluations & reevaluations (21 CFR 1.505), QI-signed
-- ---------------------------------------------------------------------------
create table public.supplier_evaluations (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null,
  supplier_id            uuid not null,
  product_id             uuid,
  evaluation_date        date not null default current_date,
  is_reevaluation        boolean not null default false,
  trigger_reason         text,
  -- 1.505(a)(1) factors: hazards, supplier procedures, FDA compliance status,
  -- food safety history / track record, storage & transport, other.
  factors_json           jsonb not null default '{}'::jsonb check (jsonb_typeof(factors_json) = 'object'),
  conclusion             text check (conclusion in ('approve', 'approve_conditional', 'do_not_approve')),
  next_due_date          date,
  qi_signed_by           uuid,
  qi_signed_at           timestamptz,
  signature_hash         text,
  voided_at              timestamptz,
  voided_by              text,
  void_reason            text,
  created_by             uuid,
  created_at             timestamptz not null default now(),
  unique (organization_id, id),
  constraint evaluations_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete restrict,
  constraint evaluations_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id),
  constraint evaluations_signer_fk foreign key (organization_id, qi_signed_by)
    references public.users (organization_id, id),
  constraint evaluations_signed_complete check (
    qi_signed_at is null or (qi_signed_by is not null and signature_hash is not null and conclusion is not null)
  ),
  constraint evaluations_void_reason check (voided_at is null or void_reason is not null)
);

-- Changes at the supplier that may trigger a reevaluation (Vettly 1).
create table public.supplier_change_events (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  supplier_id      uuid not null,
  change_type      text not null check (change_type in (
                     'ownership', 'facility', 'process', 'ingredient_source', 'certification',
                     'regulatory', 'other')),
  description      text not null,
  effective_date   date,
  triggers_reevaluation boolean not null default true,
  logged_by        text,
  created_at       timestamptz not null default now(),
  constraint changes_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Magic-link supplier upload portal (only SHA-256 of the token is stored)
-- ---------------------------------------------------------------------------
create table public.supplier_upload_tokens (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null,
  supplier_id          uuid not null,
  product_id           uuid,
  token_hash           text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  requested_doc_types  public.doc_type[] not null default '{}',
  message              text,
  expires_at           timestamptz not null,
  max_uses             integer not null default 5 check (max_uses between 1 and 25),
  use_count            integer not null default 0 check (use_count >= 0),
  revoked_at           timestamptz,
  last_used_at         timestamptz,
  created_by           uuid,
  created_at           timestamptz not null default now(),
  unique (organization_id, id),
  constraint upload_tokens_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete cascade,
  constraint upload_tokens_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id),
  constraint upload_tokens_window check (expires_at > created_at and expires_at <= created_at + interval '30 days'),
  constraint upload_tokens_uses check (use_count <= max_uses)
);

-- ---------------------------------------------------------------------------
-- Compliance documents
-- ---------------------------------------------------------------------------
create table public.compliance_documents (
  id                           uuid primary key default gen_random_uuid(),
  organization_id              uuid not null,
  supplier_id                  uuid not null,
  product_id                   uuid,
  doc_type                     public.doc_type not null,
  title                        text not null,
  -- Storage object path in bucket "compliance-docs": {organization_id}/{supplier_id}/{uuid}.{ext}
  -- (the brief calls this file_url; we store a path and mint short-lived signed URLs on demand)
  file_url                     text not null,
  file_sha256                  text check (file_sha256 ~ '^[0-9a-f]{64}$'),
  file_size_bytes              bigint check (file_size_bytes > 0),
  mime_type                    text,
  reference_no                 text,
  issue_date                   date,
  expiry_date                  date,
  certifying_body              text,
  facility_name                text,
  audit_score                  numeric(6, 2),
  audit_grade                  text,
  gfsi_scheme                  public.gfsi_scheme,
  -- 1.510(b): records must be in English or have an English translation available.
  language                     text not null default 'English',
  has_english_translation      boolean not null default true,
  translation_of_document_id   uuid,
  version_number               integer not null default 1,
  supersedes_document_id       uuid,
  -- 1.510(c): retain at least 2 years after the record stops being used.
  retain_until                 date,
  status                       public.document_status not null default 'pending_review',
  ai_extracted_metadata_json   jsonb,
  extraction_provider          text,
  extraction_error             text,
  confirmed_by                 uuid,
  confirmed_at                 timestamptz,
  confirmation_diff_json       jsonb,
  rejected_reason              text,
  source                       text not null default 'user_upload'
                                 check (source in ('user_upload', 'supplier_portal', 'system', 'import')),
  upload_token_id              uuid,
  uploaded_by                  uuid,
  uploaded_by_label            text,
  voided_at                    timestamptz,
  voided_by                    text,
  void_reason                  text,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now(),
  unique (organization_id, id),
  constraint documents_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete restrict,
  constraint documents_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id),
  constraint documents_confirmer_fk foreign key (organization_id, confirmed_by)
    references public.users (organization_id, id),
  constraint documents_token_fk foreign key (organization_id, upload_token_id)
    references public.supplier_upload_tokens (organization_id, id),
  constraint documents_translation_fk foreign key (organization_id, translation_of_document_id)
    references public.compliance_documents (organization_id, id),
  constraint documents_supersedes_fk foreign key (organization_id, supersedes_document_id)
    references public.compliance_documents (organization_id, id),
  constraint documents_dates check (expiry_date is null or issue_date is null or expiry_date >= issue_date),
  -- Human-in-the-loop: AI output can never become an active record without a confirming human.
  constraint documents_active_requires_confirmation check (
    status <> 'active' or (confirmed_by is not null and confirmed_at is not null and issue_date is not null)
  ),
  constraint documents_rejected_reason check (status <> 'rejected' or rejected_reason is not null),
  constraint documents_void_reason check (voided_at is null or void_reason is not null)
);

create table public.document_expiry_notifications (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null,
  document_id          uuid not null,
  threshold_days       integer not null check (threshold_days in (60, 30, 7)),
  channel              text not null default 'in_app',   -- 'in_app' now; email hook added later
  recipients           text[] not null default '{}',
  provider_message_id  text,
  sent_at              timestamptz not null default now(),
  unique (document_id, threshold_days),
  constraint expiry_notif_doc_fk foreign key (organization_id, document_id)
    references public.compliance_documents (organization_id, id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Verification activities (pillar 4, 21 CFR 1.506)
-- ---------------------------------------------------------------------------
create table public.verification_activities (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid not null,
  plan_id                 uuid,
  supplier_id             uuid not null,
  product_id              uuid,
  activity_type           public.verification_type not null,
  status                  text not null default 'completed' check (status in ('scheduled', 'completed')),
  due_date                date,
  performed_on            date,
  performed_by            text,
  result                  text check (result in ('pass', 'conditional', 'fail')),
  notes                   text,
  -- 1.506(e)(4)/(f): auditor qualification & independence; audit must consider FDA requirements.
  auditor_name            text,
  auditor_qualifications  text,
  auditor_independent     boolean,
  auditor_no_conflict     boolean,
  audit_scope_fda         boolean,
  audit_findings_closed   boolean,
  -- 1.506(e)(3): QI reviews and assesses results.
  qi_reviewed_by          uuid,
  qi_reviewed_at          timestamptz,
  document_id             uuid,
  voided_at               timestamptz,
  voided_by               text,
  void_reason             text,
  created_by              uuid,
  created_at              timestamptz not null default now(),
  unique (organization_id, id),
  constraint verif_plan_fk foreign key (organization_id, plan_id)
    references public.fsvp_plans (organization_id, id) on delete restrict,
  constraint verif_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id),
  constraint verif_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id),
  constraint verif_doc_fk foreign key (organization_id, document_id)
    references public.compliance_documents (organization_id, id),
  constraint verif_reviewer_fk foreign key (organization_id, qi_reviewed_by)
    references public.users (organization_id, id),
  constraint verif_completed_fields check (
    status = 'scheduled' or (performed_on is not null and result is not null)
  ),
  constraint verif_scheduled_due check (status = 'completed' or due_date is not null),
  constraint verif_void_reason check (voided_at is null or void_reason is not null)
);

-- ---------------------------------------------------------------------------
-- FDA-derived data (Vettly 1 fda_events shape: tuned matching + review)
-- ---------------------------------------------------------------------------
create table public.fda_events (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null,
  supplier_id         uuid not null,
  facility_id         uuid,
  source              public.fda_event_source not null,
  external_id         text not null,
  event_date          date,
  classification      text,
  summary             text,
  details             jsonb not null default '{}'::jsonb,
  url                 text,
  matched_fei         text,
  -- Matched by firm name (not FEI): a person must confirm it is our supplier.
  needs_match_review  boolean not null default false,
  match_rejected      boolean not null default false,
  reviewed_by         text,
  reviewed_at         timestamptz,
  is_active           boolean not null default true,   -- e.g. firm removed from an import alert
  first_seen_at       timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, supplier_id, source, external_id),
  constraint fda_events_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete cascade,
  constraint fda_events_facility_fk foreign key (organization_id, facility_id)
    references public.supplier_facilities (organization_id, id)
);

-- Entries and arrival checks (brief: shipment volume & refusal history; Vettly 1: shipment_checks).
create table public.shipments (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null,
  supplier_id          uuid not null,
  product_id           uuid,
  entry_number         text not null,
  po_number            text,
  entry_date           date not null,
  port_of_entry        text,
  lot_numbers          text[] not null default '{}',
  quantity_kg          numeric(14, 2) check (quantity_kg >= 0),
  value_usd            numeric(14, 2) check (value_usd >= 0),
  fda_disposition      text not null default 'pending' check (fda_disposition in
                         ('may_proceed', 'released_after_exam', 'detained', 'refused', 'pending')),
  refusal_charges      text,
  arrival_check_result text check (arrival_check_result in ('pass', 'fail', 'not_checked')),
  arrival_findings     jsonb not null default '{}'::jsonb,
  checked_by           text,
  checked_at           timestamptz,
  created_at           timestamptz not null default now(),
  unique (organization_id, entry_number),
  constraint shipments_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete cascade,
  constraint shipments_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id)
);

create table public.regulatory_alerts (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  supplier_id       uuid not null,
  event_id          uuid,
  alert_type        public.alert_type not null,
  fda_reference_id  text not null,
  title             text not null,
  summary           text not null default '',
  severity          public.alert_severity not null,
  source_url        text,
  event_date        date,
  match_basis       text not null default 'fei' check (match_basis in ('fei', 'product_code', 'firm_name', 'internal')),
  status            public.alert_status not null default 'open',
  is_resolved       boolean generated always as (status = 'resolved') stored,
  acknowledged_by   uuid,
  acknowledged_at   timestamptz,
  resolved_by       uuid,
  resolved_at       timestamptz,
  resolution_note   text,
  due_on            date,
  created_at        timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, supplier_id, alert_type, fda_reference_id),
  constraint alerts_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete cascade,
  constraint alerts_event_fk foreign key (organization_id, event_id)
    references public.fda_events (organization_id, id) on delete set null (event_id),
  constraint alerts_resolver_fk foreign key (organization_id, resolved_by)
    references public.users (organization_id, id),
  constraint alerts_ack_fk foreign key (organization_id, acknowledged_by)
    references public.users (organization_id, id),
  constraint alerts_resolution check (
    (status = 'resolved' and resolved_at is not null and resolution_note is not null)
    or (status <> 'resolved' and resolved_at is null)
  )
);

-- ---------------------------------------------------------------------------
-- COA results vs specs, lot holds (Vettly 1)
-- ---------------------------------------------------------------------------
create table public.capa_records (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null,
  supplier_id            uuid not null,
  product_id             uuid,
  alert_id               uuid,
  verification_id        uuid,
  source_type            text not null default 'other' check (source_type in (
                           'fda_finding', 'lab_test', 'certificate_expiry', 'audit_gap',
                           'verification_failure', 'discrepancy', 'other')),
  severity               text not null default 'major' check (severity in ('minor', 'major', 'critical')),
  title                  text not null,
  issue_description      text not null,
  containment            text,
  affected_lots          text,
  root_cause             text,
  corrective_action      text,
  preventive_action      text,
  supplier_cap           text,      -- supplier's own corrective action plan
  fsvp_update_required   boolean not null default false,
  fsvp_update_notes      text,
  effectiveness_verified boolean,
  closure_verification   text,
  status                 public.capa_status not null default 'open',
  owner_id               uuid,
  due_date               date,
  opened_by              uuid,
  opened_at              timestamptz not null default now(),
  closed_by              uuid,
  closed_at              timestamptz,
  voided_at              timestamptz,
  voided_by              text,
  void_reason            text,
  updated_at             timestamptz not null default now(),
  unique (organization_id, id),
  constraint capa_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id) on delete restrict,
  constraint capa_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id),
  constraint capa_alert_fk foreign key (organization_id, alert_id)
    references public.regulatory_alerts (organization_id, id),
  constraint capa_verification_fk foreign key (organization_id, verification_id)
    references public.verification_activities (organization_id, id),
  constraint capa_owner_fk foreign key (organization_id, owner_id)
    references public.users (organization_id, id),
  constraint capa_closer_fk foreign key (organization_id, closed_by)
    references public.users (organization_id, id),
  constraint capa_closed_fields check (
    status <> 'closed' or (closed_at is not null and closed_by is not null
                           and root_cause is not null and corrective_action is not null
                           and closure_verification is not null and effectiveness_verified is true)
  ),
  constraint capa_void_reason check (voided_at is null or void_reason is not null)
);

create table public.capa_tasks (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  capa_id          uuid not null,
  title            text not null,
  assignee_id      uuid,
  due_date         date,
  is_done          boolean not null default false,
  done_at          timestamptz,
  created_at       timestamptz not null default now(),
  unique (organization_id, id),
  constraint capa_tasks_capa_fk foreign key (organization_id, capa_id)
    references public.capa_records (organization_id, id) on delete cascade,
  constraint capa_tasks_assignee_fk foreign key (organization_id, assignee_id)
    references public.users (organization_id, id),
  constraint capa_tasks_done check (is_done = (done_at is not null))
);

-- Append-only log of supplier responses, notes and evidence (for inspectors).
create table public.capa_updates (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  capa_id           uuid not null,
  update_type       text not null check (update_type in ('note', 'supplier_response', 'status_change', 'evidence')),
  body              text not null check (length(trim(body)) > 0),
  supplier_contact  text,
  document_id       uuid,
  author_id         uuid,
  created_at        timestamptz not null default now(),
  constraint capa_updates_capa_fk foreign key (organization_id, capa_id)
    references public.capa_records (organization_id, id) on delete cascade,
  constraint capa_updates_doc_fk foreign key (organization_id, document_id)
    references public.compliance_documents (organization_id, id)
);

create table public.coa_results (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  supplier_id      uuid not null,
  product_id       uuid not null,
  document_id      uuid,
  lot_number       text not null,
  sample_date      date,
  test_date        date,
  report_date      date,
  lab_name         text,
  test_type        text,
  -- [{"parameter":"Salmonella","value":"absent","unit":"/25g"}, {"parameter":"Moisture","value":11.2,"unit":"%"}]
  values_json      jsonb not null default '[]'::jsonb check (jsonb_typeof(values_json) = 'array'),
  -- Graded server-side against product_specs (see core/coa.ts).
  status           text not null default 'pending_review' check (status in ('pending_review', 'pass', 'fail')),
  failures_json    jsonb not null default '[]'::jsonb,
  capa_id          uuid,
  qi_reviewed_by   uuid,
  qi_reviewed_at   timestamptz,
  voided_at        timestamptz,
  voided_by        text,
  void_reason      text,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  constraint coa_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id),
  constraint coa_doc_fk foreign key (organization_id, document_id)
    references public.compliance_documents (organization_id, id),
  constraint coa_capa_fk foreign key (organization_id, capa_id)
    references public.capa_records (organization_id, id)
);

create table public.lot_holds (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null,
  supplier_id      uuid not null,
  product_id       uuid,
  scope            text not null default 'lot' check (scope in ('lot', 'product', 'supplier')),
  lot_number       text,
  reason           text not null,
  capa_id          uuid,
  status           text not null default 'held' check (status in ('held', 'released')),
  held_by          text,
  held_at          timestamptz not null default now(),
  released_by      text,
  released_at      timestamptz,
  release_note     text,
  created_at       timestamptz not null default now(),
  constraint holds_supplier_fk foreign key (organization_id, supplier_id)
    references public.suppliers (organization_id, id),
  constraint holds_product_fk foreign key (organization_id, supplier_id, product_id)
    references public.products (organization_id, supplier_id, id),
  constraint holds_capa_fk foreign key (organization_id, capa_id)
    references public.capa_records (organization_id, id),
  constraint holds_scope check (
    (scope = 'lot' and lot_number is not null and product_id is not null)
    or (scope = 'product' and product_id is not null)
    or scope = 'supplier'
  ),
  constraint holds_release check (status = 'held' or (released_at is not null and release_note is not null))
);

-- ---------------------------------------------------------------------------
-- Notifications, monitor & sync runs
-- (Email delivery is intentionally out of scope: being redesigned separately.)
-- ---------------------------------------------------------------------------
create table public.notifications (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  user_id          uuid,               -- null = broadcast to org
  alert_id         uuid,
  title            text not null,
  body             text not null,
  severity         public.alert_severity not null default 'medium',
  read_at          timestamptz,
  created_at       timestamptz not null default now(),
  constraint notifications_user_fk foreign key (organization_id, user_id)
    references public.users (organization_id, id) on delete cascade,
  constraint notifications_alert_fk foreign key (organization_id, alert_id)
    references public.regulatory_alerts (organization_id, id) on delete cascade
);

create table public.monitor_runs (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete cascade,
  trigger_source     text not null default 'cron' check (trigger_source in ('cron', 'manual', 'import')),
  started_at         timestamptz not null default now(),
  finished_at        timestamptz,
  status             text not null default 'running' check (status in ('running', 'succeeded', 'partial', 'failed')),
  suppliers_checked  integer not null default 0,
  new_events         integer not null default 0,
  alerts_created     integer not null default 0,
  source_errors      jsonb not null default '[]'::jsonb
);

create table public.netsuite_sync_runs (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id) on delete cascade,
  dry_run            boolean not null default false,
  started_at         timestamptz not null default now(),
  finished_at        timestamptz,
  status             text not null default 'running' check (status in ('running', 'succeeded', 'partial', 'failed')),
  vendors_seen       integer not null default 0,
  suppliers_added    integer not null default 0,
  suppliers_updated  integer not null default 0,
  statuses_pushed    integer not null default 0,
  errors             jsonb not null default '[]'::jsonb
);

-- ---------------------------------------------------------------------------
-- Supplier discovery (global, pre-vetted reference catalogue)
-- ASSUMPTION: discovery_listings is shared reference data curated by the
-- platform operator, so it is NOT tenant-owned and has no organization_id.
-- It is read-only to tenants. Each tenant's shortlist IS tenant-owned.
-- ---------------------------------------------------------------------------
create table public.discovery_listings (
  id                    uuid primary key default gen_random_uuid(),
  company_name          text not null,
  country               char(2) not null,
  city                  text,
  product_categories    public.hazard_category[] not null default '{}',
  products              text[] not null default '{}',
  gfsi_certifications   public.gfsi_scheme[] not null default '{}',
  certification_grades  jsonb not null default '{}'::jsonb,
  fei_number            text,
  fda_registered        boolean not null default false,
  import_alert_history  boolean not null default false,
  annual_capacity       text,
  export_markets        text[] not null default '{}',
  website               text,
  description           text,
  verified_at           date not null default current_date,
  created_at            timestamptz not null default now()
);

create table public.discovery_shortlist (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  listing_id       uuid not null references public.discovery_listings (id) on delete cascade,
  note             text,
  added_by         uuid,
  created_at       timestamptz not null default now(),
  unique (organization_id, listing_id)
);

-- ---------------------------------------------------------------------------
-- Immutable, hash-chained audit trail
-- ---------------------------------------------------------------------------
create table public.audit_trail (
  id               bigint generated always as identity primary key,
  organization_id  uuid not null references public.organizations (id) on delete restrict,
  actor_id         uuid,
  actor_label      text,           -- email / "system" / legacy actor
  actor_role       text,
  entity_type      text not null,
  entity_id        text,
  action           text not null,
  before_json      jsonb,
  after_json       jsonb,
  metadata         jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default clock_timestamp(),
  prev_hash        text,
  entry_hash       text not null
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
create index users_org_idx                on public.users (organization_id);
create index suppliers_org_idx            on public.suppliers (organization_id);
create index suppliers_org_active_idx     on public.suppliers (organization_id) where archived_at is null and hidden_at is null;
create index suppliers_org_status_idx     on public.suppliers (organization_id, status);
create index suppliers_org_tier_idx       on public.suppliers (organization_id, risk_tier);
create index suppliers_fei_idx            on public.suppliers (fei_number);
create index facilities_org_idx           on public.supplier_facilities (organization_id);
create index facilities_supplier_idx      on public.supplier_facilities (supplier_id);
create index facilities_fei_idx           on public.supplier_facilities (fei_number);
create index products_org_idx             on public.products (organization_id);
create index products_supplier_idx        on public.products (supplier_id);
create index products_code_idx            on public.products (fda_product_code);
create index specs_org_idx                on public.product_specs (organization_id);
create index specs_product_idx            on public.product_specs (product_id);
create index procedures_org_idx           on public.organization_procedures (organization_id);
create index plans_org_idx                on public.fsvp_plans (organization_id);
create index plans_pair_idx               on public.fsvp_plans (supplier_id, product_id);
create index plans_review_idx             on public.fsvp_plans (organization_id, next_review_date) where status = 'signed';
create index evaluations_org_idx          on public.supplier_evaluations (organization_id);
create index evaluations_supplier_idx     on public.supplier_evaluations (supplier_id, evaluation_date desc);
create index changes_org_idx              on public.supplier_change_events (organization_id);
create index changes_supplier_idx         on public.supplier_change_events (supplier_id);
create index tokens_org_idx               on public.supplier_upload_tokens (organization_id);
create index tokens_supplier_idx          on public.supplier_upload_tokens (supplier_id);
create index docs_org_idx                 on public.compliance_documents (organization_id);
create index docs_supplier_idx            on public.compliance_documents (supplier_id);
create index docs_product_idx             on public.compliance_documents (product_id);
create index docs_expiry_idx              on public.compliance_documents (organization_id, expiry_date) where status = 'active' and voided_at is null;
create index docs_pending_idx             on public.compliance_documents (organization_id) where status = 'pending_review';
create index expiry_notif_org_idx         on public.document_expiry_notifications (organization_id);
create index verif_org_idx                on public.verification_activities (organization_id);
create index verif_plan_idx               on public.verification_activities (plan_id, performed_on desc);
create index verif_supplier_idx           on public.verification_activities (supplier_id);
create index fda_events_org_idx           on public.fda_events (organization_id);
create index fda_events_supplier_idx      on public.fda_events (supplier_id, event_date desc);
create index fda_events_review_idx        on public.fda_events (organization_id) where needs_match_review and not match_rejected;
create index shipments_org_idx            on public.shipments (organization_id);
create index shipments_supplier_idx       on public.shipments (supplier_id, entry_date desc);
create index alerts_org_open_idx          on public.regulatory_alerts (organization_id, status, created_at desc);
create index alerts_supplier_idx          on public.regulatory_alerts (supplier_id);
create index alerts_event_idx             on public.regulatory_alerts (event_id);
create index capa_org_idx                 on public.capa_records (organization_id, status);
create index capa_supplier_idx            on public.capa_records (supplier_id);
create index capa_alert_idx               on public.capa_records (alert_id);
create index capa_tasks_capa_idx          on public.capa_tasks (capa_id);
create index capa_tasks_org_idx           on public.capa_tasks (organization_id);
create index capa_updates_capa_idx        on public.capa_updates (capa_id, created_at);
create index capa_updates_org_idx         on public.capa_updates (organization_id);
create index coa_org_idx                  on public.coa_results (organization_id);
create index coa_product_idx              on public.coa_results (product_id, test_date desc);
create index holds_org_idx                on public.lot_holds (organization_id);
create index holds_active_idx             on public.lot_holds (supplier_id) where status = 'held';
create index notifications_org_idx        on public.notifications (organization_id, created_at desc);
create index monitor_runs_org_idx         on public.monitor_runs (organization_id, started_at desc);
create index netsuite_runs_org_idx        on public.netsuite_sync_runs (organization_id, started_at desc);
create index discovery_categories_idx     on public.discovery_listings using gin (product_categories);
create index discovery_certs_idx          on public.discovery_listings using gin (gfsi_certifications);
create index discovery_country_idx        on public.discovery_listings (country);
create index shortlist_org_idx            on public.discovery_shortlist (organization_id);
create index audit_org_idx                on public.audit_trail (organization_id, id desc);
create index audit_entity_idx             on public.audit_trail (entity_type, entity_id);

-- updated_at triggers
create trigger organizations_touch before update on public.organizations for each row execute function private.touch_updated_at();
create trigger users_touch         before update on public.users         for each row execute function private.touch_updated_at();
create trigger suppliers_touch     before update on public.suppliers     for each row execute function private.touch_updated_at();
create trigger products_touch      before update on public.products      for each row execute function private.touch_updated_at();
create trigger procedures_touch    before update on public.organization_procedures for each row execute function private.touch_updated_at();
create trigger plans_touch         before update on public.fsvp_plans    for each row execute function private.touch_updated_at();
create trigger documents_touch     before update on public.compliance_documents for each row execute function private.touch_updated_at();
create trigger capa_touch          before update on public.capa_records  for each row execute function private.touch_updated_at();
