-- =============================================================================
-- DEMO SEED (local `supabase db reset` and integration tests only — never run in
-- production; real VICS Foods data is brought over with scripts/migrate-from-vettly1.ts).
-- All companies, people, FEIs, DUNS and reference numbers are FICTIONAL.
-- Every date is relative to current_date so the demo never goes stale.
--
-- Logins (password for all: VettlyDemo!2026)
--   Org A  Harbor & Vine Imports LLC   admin@harborvine.test  (Admin)
--                                      qi@harborvine.test     (Qualified Individual)
--                                      viewer@harborvine.test (Viewer)
--   Org B  Northwind Provisions Inc.   admin@northwind.test   (Admin, designated QI)
--                                      qi@northwind.test      (Qualified Individual)
-- =============================================================================
begin;

-- ---------------------------------------------------------------------------
-- Organizations
-- ---------------------------------------------------------------------------
insert into public.organizations (id, name, short_name, duns_number, fsvp_importer_fei, address, compliance_email) values
  ('a0000000-0000-4000-8000-000000000001', 'Harbor & Vine Imports LLC', 'Harbor & Vine', '081234567', '3020011223', '400 Port Way, Newark, NJ 07114', 'compliance@harborvine.test'),
  ('b0000000-0000-4000-8000-000000000001', 'Northwind Provisions Inc.', 'Northwind', '079876543', '3020099881', '12 Pier Rd, Seattle, WA 98134', 'qa@northwind.test');

-- ---------------------------------------------------------------------------
-- Auth users -> profiles are created by the on_auth_user_created trigger from
-- admin-controlled app metadata (organization_id, role).
-- ---------------------------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
       extensions.crypt('VettlyDemo!2026', extensions.gen_salt('bf')), now(),
       jsonb_build_object('provider', 'email', 'providers', array['email'], 'organization_id', u.org, 'role', u.role, 'full_name', u.name),
       '{}'::jsonb, now(), now()
from (values
  ('a0000000-0000-4000-8000-0000000000a1'::uuid, 'admin@harborvine.test',  'a0000000-0000-4000-8000-000000000001', 'Admin',                'Jordan Reyes'),
  ('a0000000-0000-4000-8000-0000000000a2'::uuid, 'qi@harborvine.test',     'a0000000-0000-4000-8000-000000000001', 'Qualified_Individual', 'Dana Whitfield'),
  ('a0000000-0000-4000-8000-0000000000a3'::uuid, 'viewer@harborvine.test', 'a0000000-0000-4000-8000-000000000001', 'Viewer',               'Sam Patel'),
  ('b0000000-0000-4000-8000-0000000000b1'::uuid, 'admin@northwind.test',   'b0000000-0000-4000-8000-000000000001', 'Admin',                'Erin Lindqvist'),
  ('b0000000-0000-4000-8000-0000000000b2'::uuid, 'qi@northwind.test',      'b0000000-0000-4000-8000-000000000001', 'Qualified_Individual', 'Marco Ibáñez')
) as u(id, email, org, role, name);

insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id::text, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u where u.email like '%.test';

update public.users set qi_credentials = '{"basis":"FSPCA Foreign Supplier Verification Programs course (certificate FSVP-2023-11842)","education":"M.S. Food Science, Rutgers University","training_date":"2023-03-14","experience":"9 years import food safety","languages":["English","Spanish","Italian"],"credential_expires":"2028-03-14","verified_by":"Jordan Reyes","verified_at":"2024-01-05"}'
 where email = 'qi@harborvine.test';
update public.users set qi_designated = true, qi_credentials = '{"basis":"FSPCA FSVP course and PCQI","education":"B.S. Microbiology","training_date":"2022-09-20","experience":"12 years seafood HACCP","languages":["English","Swedish"]}'
 where email = 'admin@northwind.test';
update public.users set qi_credentials = '{"basis":"FSPCA FSVP course","education":"B.S. Food Technology","training_date":"2024-05-02","experience":"6 years","languages":["English","Spanish"]}'
 where email = 'qi@northwind.test';

-- ---------------------------------------------------------------------------
-- Org A suppliers
-- ---------------------------------------------------------------------------
insert into public.suppliers (id, organization_id, name, country, address, description, supplier_type, fei_number, duns_number,
  fda_registration_number, fda_reg_status, fda_reg_verified_at, ffr_renewed_on, us_agent_name, us_agent_email,
  contact_name, contact_email, approval_status, approved_at, approved_by, import_alert_checked_at, import_alert_checked_by,
  last_checked_at, last_evaluation_date, next_evaluation_due, next_verification_due, reevaluation_required, reevaluation_reason, reevaluation_since) values
  ('11111111-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Frantoio Colline Toscane S.r.l.', 'IT',
   'Via del Frantoio 12, 53024 Montalcino (SI), Italy', 'Family-owned mill producing extra virgin olive oil', 'manufacturer', '3012845571', '438112907',
   '11873462910', 'Active', now() - interval '40 days', current_date - 40, 'Gemini Regulatory LLC', 'agent@gemini-reg.test',
   'Lucia Bianchi', 'qualita@frantoio-ct.test', 'approved', now() - interval '300 days', 'a0000000-0000-4000-8000-0000000000a2',
   now() - interval '25 days', 'qi@harborvine.test', now() - interval '1 day', current_date - 300, current_date + 795, current_date + 65, false, null, null),
  ('11111111-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Mekong Delta Seafood JSC', 'VN',
   'Lot 22, Tra Noc 1 Industrial Zone, Can Tho, Vietnam', 'Farmed whiteleg shrimp processor (frozen, peeled, cooked)', 'manufacturer', '3009377412', '556720431',
   '17720498123', 'Active', now() - interval '60 days', current_date - 60, 'Pacific Food Agents Inc.', 'us@pfa.test',
   'Nguyen Thi Lan', 'qa@mekongdelta.test', 'watch', now() - interval '500 days', 'a0000000-0000-4000-8000-0000000000a2',
   now() - interval '80 days', 'qi@harborvine.test', now() - interval '1 day', current_date - 500, current_date + 595, current_date - 15,
   true, 'Import Alert 16-129 listing (DWPE)', now() - interval '79 days'),
  ('11111111-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Empacadora Aguacates del Valle S.A. de C.V.', 'MX',
   'Carretera Uruapan-Pátzcuaro km 3.5, Uruapan, Michoacán, Mexico', 'Hass avocado packinghouse', 'manufacturer', '3004563201', '812004339',
   '13391048721', 'Active', now() - interval '55 days', current_date - 55, null, null,
   'Ricardo Montes', 'calidad@aguacatesvalle.test', 'conditional', now() - interval '200 days', 'a0000000-0000-4000-8000-0000000000a2',
   now() - interval '120 days', 'qi@harborvine.test', now() - interval '1 day', current_date - 200, current_date + 895, current_date + 20, false, null, null),
  ('11111111-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'Andes Grain Exporters S.A.C.', 'PE',
   'Av. Industrial 1450, Juliaca, Puno, Peru', 'Organic white and red quinoa, cleaned and saponin-washed', 'manufacturer', '3011198764', '930045112',
   '19937710245', 'Active', now() - interval '30 days', current_date - 30, 'Andes Trade US', 'info@andestrade.test',
   'Rosa Quispe', 'export@andesgrain.test', 'approved', now() - interval '150 days', 'a0000000-0000-4000-8000-0000000000a2',
   now() - interval '30 days', 'qi@harborvine.test', now() - interval '1 day', current_date - 150, current_date + 945, current_date + 120, false, null, null),
  ('11111111-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'Malabar Spice Processors Pvt. Ltd.', 'IN',
   'KINFRA Food Processing Park, Kakkanchery, Kerala, India', 'Ground black pepper and turmeric, steam-treated', 'manufacturer', '3006781123', '650338209',
   '15520398811', 'Active', now() - interval '45 days', current_date - 45, 'Spice Route Agents', 'agent@spiceroute.test',
   'Anil Menon', 'qc@malabarspice.test', 'hold', null, null,
   now() - interval '60 days', 'qi@harborvine.test', now() - interval '1 day', current_date - 420, current_date + 675, current_date - 5,
   true, 'FDA Warning Letter', now() - interval '69 days'),
  ('11111111-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'Anatolia Dried Fruits A.Ş.', 'TR',
   'Organize Sanayi Bölgesi 4. Cadde No:7, Malatya, Türkiye', 'Sun-dried apricots and figs', 'manufacturer', '3010442290', null,
   null, 'Unverified', null, null, null, null,
   'Mehmet Kaya', 'export@anatoliadried.test', 'pending', null, null,
   null, null, now() - interval '20 days', null, null, null, false, null, null);

-- Facilities (Vettly 1 model: a supplier can have several FDA-registered sites)
insert into public.supplier_facilities (organization_id, supplier_id, name, short_name, city, country, address, fei_number, ffr_number, ffr_status, fda_locked, fda_source, created_by) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', 'Mekong Delta Seafood JSC - Soc Trang plant', 'Soc Trang', 'Soc Trang', 'VN', 'An Hiep IZ, Soc Trang', '3009377498', '17720498777', 'Active', true, 'Added automatically from FDA records (demo)', 'FDA records (automatic)'),
  ('a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000003', 'Aguacates del Valle - Tancítaro packhouse', 'Tancítaro', 'Tancítaro', 'MX', 'Camino a Tancítaro s/n', null, null, null, false, null, 'qi@harborvine.test');

-- Products (FDA product codes are illustrative)
insert into public.products (id, organization_id, supplier_id, name, sku, fda_product_code, hs_code, hazard_category, is_rte, intended_use, allergens,
  sahcodha, sahcodha_hazards, controlled_by, fsvp_pathway, pathway_section, pathway_reason, link_status, hold_reason) values
  ('33333333-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000001', 'Extra virgin olive oil, 1 L tin', 'HV-OIL-1L', '26A--03', '1509.20', 'oils_fats', true, 'Retail, consumed without further processing', '{}', false, null, 'not_applicable', 'full', null, null, 'approved', null),
  ('33333333-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', 'Frozen cooked peeled shrimp 31/40', 'HV-SHR-3140', '16J--17', '1605.21', 'seafood', true, 'Retail frozen, thaw and eat', '{shellfish}', true, 'Veterinary drug residues (nitrofurans); Listeria monocytogenes', 'supplier', 'full', null, null, 'on_hold', 'Import Alert 16-129 (DWPE)'),
  ('33333333-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000003', 'Hass avocados, fresh, 48ct', 'HV-AVO-48', '20A--05', '0804.40', 'fresh_produce', true, 'Retail fresh produce', '{}', false, null, 'supplier', 'full', null, null, 'conditional', null),
  ('33333333-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000004', 'Organic white quinoa, 25 kg', 'HV-QUI-25', '02A--99', '1008.50', 'grains_cereals', false, 'Ingredient; customer cooks before eating', '{}', false, null, 'supplier', 'full', null, null, 'approved', null),
  ('33333333-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000005', 'Ground black pepper, steam-treated, 25 kg', 'HV-PEP-25', '28A--12', '0904.22', 'spices', true, 'Food service seasoning, no further kill step', '{}', true, 'Salmonella', 'supplier', 'full', null, null, 'on_hold', 'FDA Warning Letter (Salmonella)'),
  ('33333333-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000006', 'Sun-dried apricots, unsulphured, 12.5 kg', 'HV-APR-12', '21J--06', '0813.10', 'dried_fruits', true, 'Retail snack', '{}', false, null, 'supplier', null, null, null, 'pending', null);

insert into public.product_specs (organization_id, product_id, parameter, unit, kind, min_value, max_value, expected, method, citation) values
  ('a0000000-0000-4000-8000-000000000001', '33333333-0000-4000-8000-000000000004', 'Moisture', '%', 'max', null, 13.5, null, 'AOAC 925.10', 'Purchase specification'),
  ('a0000000-0000-4000-8000-000000000001', '33333333-0000-4000-8000-000000000004', 'Saponin', '%', 'max', null, 0.12, null, 'Afrosimetric', 'Purchase specification'),
  ('a0000000-0000-4000-8000-000000000001', '33333333-0000-4000-8000-000000000005', 'Salmonella', '/25g', 'absent', null, null, null, 'BAM Ch. 5', 'FDA Compliance Program 7303.009');

-- ---------------------------------------------------------------------------
-- Written procedures: 5 of 8 approved (pillar 1 ≈ 63%)
-- ---------------------------------------------------------------------------
insert into public.organization_procedures (organization_id, procedure_key, title, body, version, status, approved_by, approved_at, review_due)
select 'a0000000-0000-4000-8000-000000000001', k, t, b, 1, 'approved', 'a0000000-0000-4000-8000-0000000000a2', now() - interval '200 days', current_date + 165
from (values
  ('hazard_analysis', 'Hazard analysis', 'The QI identifies and evaluates known or reasonably foreseeable biological, chemical (including radiological) and physical hazards for each food (21 CFR 1.504), using FDA guidance, supplier HACCP plans and literature...'),
  ('supplier_evaluation', 'Supplier evaluation', 'Before importing and at least every 3 years, the QI evaluates the foreign supplier''s performance and the risk posed by the food (21 CFR 1.505)...'),
  ('supplier_approval', 'Supplier approval', 'Only suppliers with a signed evaluation concluding approve or approve-with-conditions may ship. NetSuite vendor status mirrors the FSVP status...'),
  ('verification_activities', 'Verification activities', 'Verification activities are selected per 21 CFR 1.506; SAHCODHA hazards controlled by the supplier require an annual onsite audit unless a written determination is made...'),
  ('corrective_actions', 'Corrective actions', 'When the supplier does not produce food per FDA requirements, the QI opens a CAPA, places holds, and documents root cause, correction and effectiveness (21 CFR 1.508)...')
) as p(k, t, b);
insert into public.organization_procedures (organization_id, procedure_key, title, body, version, status) values
  ('a0000000-0000-4000-8000-000000000001', 'reevaluation', 'Reevaluation', 'Draft: triggers for reevaluation include FDA enforcement findings, supplier changes...', 1, 'draft');

-- ---------------------------------------------------------------------------
-- Signed supplier evaluations
-- ---------------------------------------------------------------------------
insert into public.supplier_evaluations (organization_id, supplier_id, product_id, evaluation_date, is_reevaluation, factors_json, conclusion, next_due_date, qi_signed_by, qi_signed_at, signature_hash)
select 'a0000000-0000-4000-8000-000000000001', s, p, current_date - d, false,
       jsonb_build_object('hazards', h, 'supplier_procedures', 'HACCP plan and prerequisite programs reviewed', 'fda_compliance_status', 'Data Dashboard checked; no open compliance actions at evaluation',
                          'track_record', tr, 'storage_transport', 'Reefer/ambient as applicable; temperature logs reviewed'),
       c, current_date - d + 1095, 'a0000000-0000-4000-8000-0000000000a2', now() - make_interval(days => d),
       encode(extensions.digest(convert_to(s::text || p::text || d::text, 'UTF8'), 'sha256'), 'hex')
from (values
  ('11111111-0000-4000-8000-000000000001'::uuid, '33333333-0000-4000-8000-000000000001'::uuid, 300, 'Adulteration (economically motivated)', 'Five years of conforming COAs', 'approve'),
  ('11111111-0000-4000-8000-000000000002'::uuid, '33333333-0000-4000-8000-000000000002'::uuid, 500, 'Vet drug residues; Listeria', 'Two clean audits before 2025', 'approve'),
  ('11111111-0000-4000-8000-000000000003'::uuid, '33333333-0000-4000-8000-000000000003'::uuid, 200, 'Listeria and Salmonella on skin', 'VAI inspection; corrective actions accepted', 'approve_conditional'),
  ('11111111-0000-4000-8000-000000000004'::uuid, '33333333-0000-4000-8000-000000000004'::uuid, 150, 'Saponins; foreign material', 'Clean history', 'approve'),
  ('11111111-0000-4000-8000-000000000005'::uuid, '33333333-0000-4000-8000-000000000005'::uuid, 420, 'Salmonella', 'Steam treatment validated 2023', 'approve')
) as e(s, p, d, h, tr, c);

-- ---------------------------------------------------------------------------
-- FSVP plans (signed for Frantoio, Andes, Malabar; superseded+signed history for Mekong; draft for Aguacates)
-- ---------------------------------------------------------------------------
insert into public.fsvp_plans (id, organization_id, supplier_id, product_id, version, status, intended_use_json, hazard_analysis_json,
  verification_frequency, verification_type, verification_justification, qi_signed_by, qi_signed_at, signature_hash, attestation, qi_credentials_snapshot, next_review_date)
select x.id, 'a0000000-0000-4000-8000-000000000001', x.s, x.p, 1, x.st::public.plan_status, x.iu::jsonb, x.ha::jsonb, x.f::public.verification_frequency, x.t::public.verification_type, x.j,
       case when x.st = 'draft' then null else 'a0000000-0000-4000-8000-0000000000a2'::uuid end,
       case when x.st = 'draft' then null else now() - make_interval(days => x.d) end,
       case when x.st = 'draft' then null else encode(extensions.digest(convert_to(x.id::text || x.ha, 'UTF8'), 'sha256'), 'hex') end,
       case when x.st = 'draft' then null else 'I have reviewed the hazard analysis and verification activities for this food and supplier and approve this FSVP.' end,
       case when x.st = 'draft' then null else (select qi_credentials from public.users where email = 'qi@harborvine.test') end,
       case when x.st = 'draft' then null else current_date - x.d + 365 end
from (values
  ('44444444-0000-4000-8000-000000000001'::uuid, '11111111-0000-4000-8000-000000000001'::uuid, '33333333-0000-4000-8000-000000000001'::uuid, 'signed', 290,
   '{"ready_to_eat":true,"further_processing":false,"kill_step_by":"none","consumers":"general","description":"Retail olive oil, used as is"}',
   '{"hazards":[{"id":"h1","kind":"biological","hazard":"No pathogen of concern (low water activity, acidic polyphenols)","severity":1,"likelihood":1,"sahcodha":false,"requires_control":false,"controlled_by":"not_applicable","rationale":"No pathogen growth or survival documented in EVOO"},{"id":"h2","kind":"chemical","chemical_subtype":"other","hazard":"Adulteration with lower-grade or seed oils","severity":2,"likelihood":2,"sahcodha":false,"requires_control":false,"controlled_by":"not_applicable","rationale":"Economically motivated; addressed via COA and supplier evaluation"},{"id":"h3","kind":"physical","hazard":"Metal fragments from tin seaming","severity":2,"likelihood":1,"sahcodha":false,"requires_control":false,"controlled_by":"not_applicable","rationale":"Seaming checks in supplier GMPs"}],"factors_considered":["formulation","raw_materials","packaging_labeling","storage_distribution","intended_use"]}',
   'annual', 'records_review', 'No hazard requiring control; annual review of BRCGS certificate and lot COAs gives adequate assurance.'),
  ('44444444-0000-4000-8000-000000000004'::uuid, '11111111-0000-4000-8000-000000000004'::uuid, '33333333-0000-4000-8000-000000000004'::uuid, 'signed', 140,
   '{"ready_to_eat":false,"further_processing":true,"kill_step_by":"customer","consumers":"general","description":"Sold to food manufacturers who cook it"}',
   '{"hazards":[{"id":"h1","kind":"biological","hazard":"Salmonella","severity":4,"likelihood":1,"sahcodha":false,"requires_control":false,"controlled_by":"not_applicable","rationale":"Cooked by customer; low prevalence in dry grains"},{"id":"h2","kind":"chemical","chemical_subtype":"other","hazard":"Residual saponins","severity":2,"likelihood":3,"sahcodha":false,"requires_control":true,"controlled_by":"supplier","rationale":"Washing step at supplier removes saponins"},{"id":"h3","kind":"physical","hazard":"Stones and glass","severity":3,"likelihood":2,"sahcodha":false,"requires_control":true,"controlled_by":"supplier","rationale":"Optical sorter and destoner at supplier"}],"factors_considered":["raw_materials","harvesting_processing","transport","intended_use"]}',
   'annual', 'sampling_testing', 'Supplier-controlled non-SAHCODHA hazards; lot COA plus annual third-party testing of saponin and foreign material.'),
  ('44444444-0000-4000-8000-000000000005'::uuid, '11111111-0000-4000-8000-000000000005'::uuid, '33333333-0000-4000-8000-000000000005'::uuid, 'signed', 400,
   '{"ready_to_eat":true,"further_processing":false,"kill_step_by":"none","consumers":"food_service","description":"Seasoning applied after cooking"}',
   '{"hazards":[{"id":"h1","kind":"biological","hazard":"Salmonella","severity":5,"likelihood":3,"sahcodha":true,"requires_control":true,"controlled_by":"supplier","rationale":"Pepper is a known Salmonella vehicle; steam treatment at supplier is the control"},{"id":"h2","kind":"chemical","chemical_subtype":"pesticide","hazard":"Pesticide residues","severity":2,"likelihood":2,"sahcodha":false,"requires_control":false,"controlled_by":"not_applicable","rationale":"Monitored via supplier COA"},{"id":"h3","kind":"physical","hazard":"Stones, stems","severity":2,"likelihood":2,"sahcodha":false,"requires_control":false,"controlled_by":"not_applicable","rationale":"Sieving and magnets"}],"factors_considered":["raw_materials","harvesting_processing","sanitation","intended_use","other"]}',
   'annual', 'onsite_audit', 'SAHCODHA hazard controlled by the supplier: annual onsite audit by a qualified independent auditor (21 CFR 1.506(d)(2)).'),
  ('44444444-0000-4000-8000-000000000002'::uuid, '11111111-0000-4000-8000-000000000002'::uuid, '33333333-0000-4000-8000-000000000002'::uuid, 'signed', 480,
   '{"ready_to_eat":true,"further_processing":false,"kill_step_by":"none","consumers":"general","description":"Thaw and eat"}',
   '{"hazards":[{"id":"h1","kind":"chemical","chemical_subtype":"drug_residue","hazard":"Nitrofurans and chloramphenicol","severity":4,"likelihood":3,"sahcodha":true,"requires_control":true,"controlled_by":"supplier_raw_material_supplier","rationale":"Aquaculture drug use upstream"},{"id":"h2","kind":"biological","hazard":"Listeria monocytogenes","severity":5,"likelihood":2,"sahcodha":true,"requires_control":true,"controlled_by":"supplier","rationale":"Cooked RTE; post-cook contamination risk"},{"id":"h3","kind":"physical","hazard":"Shell fragments","severity":1,"likelihood":3,"sahcodha":false,"requires_control":false,"controlled_by":"not_applicable","rationale":"Low severity"}],"factors_considered":["raw_materials","harvesting_processing","sanitation","transport","intended_use"]}',
   'annual', 'onsite_audit', 'SAHCODHA hazards controlled by the supplier: annual onsite audit plus lot testing for drug residues.')
) as x(id, s, p, st, d, iu, ha, f, t, j);

insert into public.fsvp_plans (id, organization_id, supplier_id, product_id, version, status, intended_use_json, hazard_analysis_json)
values ('44444444-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000003', '33333333-0000-4000-8000-000000000003', 1, 'draft',
  '{"ready_to_eat":true,"further_processing":false,"kill_step_by":"none","consumers":"general","description":"Fresh retail avocados"}',
  '{"hazards":[{"id":"h1","kind":"biological","hazard":"Listeria monocytogenes on skin","severity":4,"likelihood":2,"sahcodha":true,"requires_control":true,"controlled_by":"supplier","rationale":"Cross-contamination to flesh when cut"}],"factors_considered":["harvesting_processing","sanitation"]}');

-- ---------------------------------------------------------------------------
-- Verification activities
-- ---------------------------------------------------------------------------
insert into public.verification_activities (organization_id, plan_id, supplier_id, product_id, activity_type, status, due_date, performed_on, performed_by, result, notes,
  auditor_name, auditor_qualifications, auditor_independent, auditor_no_conflict, audit_scope_fda, audit_findings_closed, qi_reviewed_by, qi_reviewed_at) values
  ('a0000000-0000-4000-8000-000000000001', '44444444-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000001', '33333333-0000-4000-8000-000000000001', 'records_review', 'completed', null, current_date - 45, 'Dana Whitfield', 'pass', 'BRCGS certificate and 6 lot COAs reviewed', null, null, null, null, null, null, 'a0000000-0000-4000-8000-0000000000a2', now() - interval '45 days'),
  ('a0000000-0000-4000-8000-000000000001', '44444444-0000-4000-8000-000000000004', '11111111-0000-4000-8000-000000000004', '33333333-0000-4000-8000-000000000004', 'sampling_testing', 'completed', null, current_date - 60, 'Eurofins Lima', 'pass', 'Saponin 0.04%, no foreign material', null, null, null, null, null, null, 'a0000000-0000-4000-8000-0000000000a2', now() - interval '58 days'),
  ('a0000000-0000-4000-8000-000000000001', '44444444-0000-4000-8000-000000000005', '11111111-0000-4000-8000-000000000005', '33333333-0000-4000-8000-000000000005', 'onsite_audit', 'completed', null, current_date - 380, 'SGS India', 'pass', 'Steam sterilizer validated', 'R. Iyer', 'SQF lead auditor, PCQI', true, true, true, true, 'a0000000-0000-4000-8000-0000000000a2', now() - interval '375 days'),
  ('a0000000-0000-4000-8000-000000000001', '44444444-0000-4000-8000-000000000005', '11111111-0000-4000-8000-000000000005', '33333333-0000-4000-8000-000000000005', 'onsite_audit', 'scheduled', current_date - 5, null, null, null, 'Annual audit — overdue', null, null, null, null, null, null, null, null),
  ('a0000000-0000-4000-8000-000000000001', '44444444-0000-4000-8000-000000000002', '11111111-0000-4000-8000-000000000002', '33333333-0000-4000-8000-000000000002', 'onsite_audit', 'completed', null, current_date - 470, 'Bureau Veritas Vietnam', 'pass', null, 'T. Pham', 'BRCGS auditor', true, true, true, true, 'a0000000-0000-4000-8000-0000000000a2', now() - interval '465 days');

-- ---------------------------------------------------------------------------
-- Compliance documents (all confirmed by the QI except one pending review).
-- Several expire within 30 days.
-- ---------------------------------------------------------------------------
insert into public.compliance_documents (organization_id, supplier_id, product_id, doc_type, title, file_url, file_sha256, file_size_bytes, mime_type,
  issue_date, expiry_date, certifying_body, facility_name, audit_score, audit_grade, gfsi_scheme, language, has_english_translation, status,
  ai_extracted_metadata_json, extraction_provider, confirmed_by, confirmed_at, source, retain_until)
select 'a0000000-0000-4000-8000-000000000001', s, p, t::public.doc_type, title,
       'a0000000-0000-4000-8000-000000000001/' || s || '/' || md5(title) || '.pdf', encode(extensions.digest(title, 'sha256'), 'hex'), 182044, 'application/pdf',
       current_date + i, case when e is null then null else current_date + e end, cb, fac, sc, gr, sch::public.gfsi_scheme, lang, true,
       st::public.document_status,
       case when st = 'pending_review' then jsonb_build_object('values', jsonb_build_object('doc_type', t, 'issue_date', current_date + i), 'provider', 'mock', 'warnings', jsonb_build_array('Mock extractor')) end,
       case when st = 'pending_review' then 'mock' end,
       case when st = 'active' then 'a0000000-0000-4000-8000-0000000000a2'::uuid end,
       case when st = 'active' then now() - interval '20 days' end, 'user_upload', current_date + 730
from (values
  -- Frantoio: complete, all valid
  ('11111111-0000-4000-8000-000000000001'::uuid, null::uuid, 'gfsi_certificate', 'BRCGS Food Safety certificate', -200, 165, 'Bureau Veritas Italia', 'Montalcino mill', null::numeric, 'AA', 'BRCGS', 'English', 'active'),
  ('11111111-0000-4000-8000-000000000001'::uuid, null, 'food_safety_plan', 'HACCP plan rev. 7', -400, null, null, 'Montalcino mill', null, null, null, 'Italian', 'active'),
  ('11111111-0000-4000-8000-000000000001'::uuid, null, 'fda_registration_verification', 'FDA FFR confirmation', -40, 380, 'FDA FURLS', null, null, null, null, 'English', 'active'),
  ('11111111-0000-4000-8000-000000000001'::uuid, '33333333-0000-4000-8000-000000000001', 'coa', 'COA lot 24-118 (acidity, peroxide)', -30, null, 'Laboratorio Chimico Siena', null, null, null, null, 'English', 'active'),
  -- Mekong: certificate EXPIRES IN 9 DAYS
  ('11111111-0000-4000-8000-000000000002'::uuid, null, 'gfsi_certificate', 'BRCGS certificate - Can Tho', -356, 9, 'Bureau Veritas Vietnam', 'Can Tho plant', null, 'A', 'BRCGS', 'English', 'active'),
  ('11111111-0000-4000-8000-000000000002'::uuid, null, 'haccp_harpc_plan', 'Seafood HACCP plan', -300, null, null, 'Can Tho plant', null, null, null, 'English', 'active'),
  ('11111111-0000-4000-8000-000000000002'::uuid, null, 'fda_registration_verification', 'FDA FFR confirmation', -60, 400, 'FDA FURLS', null, null, null, null, 'English', 'active'),
  ('11111111-0000-4000-8000-000000000002'::uuid, '33333333-0000-4000-8000-000000000002', 'lab_result', 'Nitrofuran screen lot VN-882', -100, null, 'Eurofins Sac Ky Hai Dang', null, null, null, null, 'English', 'active'),
  -- Aguacates: GLOBALG.A.P. EXPIRES IN 12 DAYS, letter of guarantee expires in 26 days; no COA
  ('11111111-0000-4000-8000-000000000003'::uuid, null, 'gfsi_certificate', 'GLOBALG.A.P. IFA certificate', -353, 12, 'Primus Auditing Ops', 'Uruapan packhouse', 94, null, 'GLOBALG_A_P', 'Spanish', 'active'),
  ('11111111-0000-4000-8000-000000000003'::uuid, null, 'food_safety_plan', 'Plan de inocuidad alimentaria', -250, null, null, 'Uruapan packhouse', null, null, null, 'Spanish', 'active'),
  ('11111111-0000-4000-8000-000000000003'::uuid, null, 'fda_registration_verification', 'FDA FFR confirmation', -55, 420, 'FDA FURLS', null, null, null, null, 'English', 'active'),
  ('11111111-0000-4000-8000-000000000003'::uuid, null, 'letter_of_guarantee', 'Continuing guarantee 2026', -339, 26, null, null, null, null, null, 'English', 'active'),
  -- Andes: complete; FDA registration verification EXPIRES IN 25 DAYS
  ('11111111-0000-4000-8000-000000000004'::uuid, null, 'gfsi_certificate', 'SQF Food Safety Code certificate', -100, 265, 'NSF Peru', 'Juliaca plant', 97, 'Excellent', 'SQF', 'English', 'active'),
  ('11111111-0000-4000-8000-000000000004'::uuid, null, 'food_safety_plan', 'Food safety plan v3', -120, null, null, 'Juliaca plant', null, null, null, 'English', 'active'),
  ('11111111-0000-4000-8000-000000000004'::uuid, null, 'fda_registration_verification', 'FDA FFR confirmation', -705, 25, 'FDA FURLS', null, null, null, null, 'English', 'active'),
  ('11111111-0000-4000-8000-000000000004'::uuid, '33333333-0000-4000-8000-000000000004', 'coa', 'COA lot Q-2611', -20, null, 'SGS del Peru', null, null, null, null, 'English', 'active'),
  -- Malabar: audit EXPIRED, food safety plan on file
  ('11111111-0000-4000-8000-000000000005'::uuid, null, 'third_party_audit', 'SGS audit report 2025', -380, -15, 'SGS India', 'Kakkanchery plant', 88, null, 'FSSC_22000', 'English', 'active'),
  ('11111111-0000-4000-8000-000000000005'::uuid, null, 'food_safety_plan', 'Food safety plan incl. steam sterilization', -500, null, null, 'Kakkanchery plant', null, null, null, 'English', 'active'),
  ('11111111-0000-4000-8000-000000000005'::uuid, null, 'fda_registration_verification', 'FDA FFR confirmation', -45, 400, 'FDA FURLS', null, null, null, null, 'English', 'active'),
  -- Anatolia: one upload waiting for human review (AI never auto-saves)
  ('11111111-0000-4000-8000-000000000006'::uuid, null, 'third_party_audit', 'IFS audit report (uploaded by supplier)', -60, 300, null, null, null, null, null, 'Turkish', 'pending_review')
) as d(s, p, t, title, i, e, cb, fac, sc, gr, sch, lang, st);
update public.compliance_documents set source = 'supplier_portal', uploaded_by_label = 'Supplier (via upload link)'
 where status = 'pending_review' and organization_id = 'a0000000-0000-4000-8000-000000000001';

-- ---------------------------------------------------------------------------
-- FDA events: history + the 2 ACTIVE alerts (Mekong DWPE, Malabar Warning Letter)
-- external_ids match core/fda-fixtures.ts so a monitor run does not duplicate them.
-- ---------------------------------------------------------------------------
insert into public.fda_events (id, organization_id, supplier_id, source, external_id, event_date, classification, summary, url, matched_fei, needs_match_review, is_active) values
  ('55555555-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', 'import_alert', 'IA-16-129:3009377412', current_date - 80, 'DWPE',
   'Detention Without Physical Examination of aquaculture seafood products due to unapproved drugs (nitrofurans)', 'https://www.accessdata.fda.gov/cms_ia/importalert_33.html', '3009377412', false, true),
  ('55555555-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', 'import_refusal', 'MOCK-REF-VN-2201', current_date - 120, 'Charges NITROFURAN', 'Shrimp, frozen, peeled - FDA sampled', 'https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=3009377412', '3009377412', false, true),
  ('55555555-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', 'import_refusal', 'MOCK-REF-VN-2202', current_date - 95, 'Charges VETDRUGRES', 'Shrimp, frozen, raw', 'https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=3009377412', '3009377412', false, true),
  ('55555555-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000005', 'warning_letter', 'MOCK-WL-IN-5501', current_date - 70, 'Warning Letter',
   'Salmonella in ground black pepper; inadequate preventive controls (21 CFR 117)', 'https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=3006781123', '3006781123', false, true),
  ('55555555-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000005', 'inspection', 'MOCK-INS-IN-5500', current_date - 150, 'OAI', 'Foreign food inspection - Spices', null, '3006781123', false, true),
  ('55555555-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000001', 'inspection', 'MOCK-INS-IT-1101', current_date - 540, 'NAI', 'Foreign food inspection - Olive oil', null, '3012845571', false, true),
  ('55555555-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000003', 'inspection', 'MOCK-INS-MX-3301', current_date - 700, 'VAI', 'Produce Safety - Avocados', null, '3004563201', false, true),
  ('55555555-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000003', 'citation', 'MOCK-INS-MX-3301-21CFR112.111', current_date - 700, '21 CFR 112.111', 'Sanitation of harvest containers not documented', null, '3004563201', false, true),
  ('55555555-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000004', 'inspection', 'MOCK-INS-PE-4401', current_date - 400, 'NAI', 'Foreign food inspection - Grains', null, '3011198764', false, true);

insert into public.regulatory_alerts (id, organization_id, supplier_id, event_id, alert_type, fda_reference_id, title, summary, severity, source_url, event_date, match_basis, status, created_at) values
  ('66666666-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', '55555555-0000-4000-8000-000000000001', 'import_alert', 'IA-16-129:3009377412',
   'Import Alert 16-129 listing (DWPE)', 'Mekong Delta Seafood JSC added to Import Alert 16-129 (nitrofurans). Shipments are detained without physical examination.', 'critical',
   'https://www.accessdata.fda.gov/cms_ia/importalert_33.html', current_date - 80, 'fei', 'open', now() - interval '79 days'),
  ('66666666-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000005', '55555555-0000-4000-8000-000000000004', 'warning_letter', 'MOCK-WL-IN-5501',
   'FDA Warning Letter', 'Salmonella in ground black pepper; inadequate preventive controls (21 CFR 117).', 'critical',
   'https://datadashboard.fda.gov/oii/firmprofile.htm?FEIs=3006781123', current_date - 70, 'fei', 'acknowledged', now() - interval '69 days'),
  ('66666666-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', '55555555-0000-4000-8000-000000000002', 'border_refusal', 'MOCK-REF-VN-2201',
   'FDA import refusal', 'Shrimp refused: nitrofuran residues.', 'critical', null, current_date - 120, 'fei', 'open', now() - interval '119 days');
update public.regulatory_alerts set status = 'resolved', resolved_by = 'a0000000-0000-4000-8000-0000000000a2', resolved_at = now() - interval '100 days',
  resolution_note = 'Lot destroyed; superseded by Import Alert listing' where id = '66666666-0000-4000-8000-000000000003';
update public.regulatory_alerts set acknowledged_by = 'a0000000-0000-4000-8000-0000000000a2', acknowledged_at = now() - interval '68 days'
 where id = '66666666-0000-4000-8000-000000000002';

-- Shipments (entry history incl. refusals)
insert into public.shipments (organization_id, supplier_id, product_id, entry_number, po_number, entry_date, port_of_entry, lot_numbers, quantity_kg, value_usd, fda_disposition, refusal_charges, arrival_check_result, checked_by, checked_at)
select 'a0000000-0000-4000-8000-000000000001', s, p, 'HV-' || lpad(n::text, 5, '0'), 'PO-' || (24000 + n), current_date - d, port, array['L' || n], kg, usd, disp, ch,
       case when disp = 'refused' then 'fail' else 'pass' end, 'warehouse@harborvine.test', now() - make_interval(days => d - 2)
from (values
  (1,  '11111111-0000-4000-8000-000000000001'::uuid, '33333333-0000-4000-8000-000000000001'::uuid, 330, 'Newark, NJ', 18000, 126000, 'may_proceed', null),
  (2,  '11111111-0000-4000-8000-000000000001'::uuid, '33333333-0000-4000-8000-000000000001'::uuid, 240, 'Newark, NJ', 18000, 129600, 'may_proceed', null),
  (3,  '11111111-0000-4000-8000-000000000001'::uuid, '33333333-0000-4000-8000-000000000001'::uuid, 150, 'Newark, NJ', 20000, 148000, 'released_after_exam', null),
  (4,  '11111111-0000-4000-8000-000000000001'::uuid, '33333333-0000-4000-8000-000000000001'::uuid, 60,  'Newark, NJ', 20000, 151000, 'may_proceed', null),
  (5,  '11111111-0000-4000-8000-000000000002'::uuid, '33333333-0000-4000-8000-000000000002'::uuid, 300, 'Long Beach, CA', 22000, 198000, 'may_proceed', null),
  (6,  '11111111-0000-4000-8000-000000000002'::uuid, '33333333-0000-4000-8000-000000000002'::uuid, 210, 'Long Beach, CA', 22000, 201000, 'may_proceed', null),
  (7,  '11111111-0000-4000-8000-000000000002'::uuid, '33333333-0000-4000-8000-000000000002'::uuid, 120, 'Long Beach, CA', 22000, 205000, 'refused', 'NITROFURAN'),
  (8,  '11111111-0000-4000-8000-000000000002'::uuid, '33333333-0000-4000-8000-000000000002'::uuid, 95,  'Long Beach, CA', 22000, 205000, 'refused', 'VETDRUGRES'),
  (9,  '11111111-0000-4000-8000-000000000003'::uuid, '33333333-0000-4000-8000-000000000003'::uuid, 90,  'Laredo, TX', 19000, 61000, 'may_proceed', null),
  (10, '11111111-0000-4000-8000-000000000003'::uuid, '33333333-0000-4000-8000-000000000003'::uuid, 45,  'Laredo, TX', 19000, 64000, 'may_proceed', null),
  (11, '11111111-0000-4000-8000-000000000003'::uuid, '33333333-0000-4000-8000-000000000003'::uuid, 10,  'Laredo, TX', 19500, 66000, 'may_proceed', null),
  (12, '11111111-0000-4000-8000-000000000004'::uuid, '33333333-0000-4000-8000-000000000004'::uuid, 200, 'Miami, FL', 24000, 72000, 'may_proceed', null),
  (13, '11111111-0000-4000-8000-000000000004'::uuid, '33333333-0000-4000-8000-000000000004'::uuid, 80,  'Miami, FL', 24000, 74500, 'may_proceed', null),
  (14, '11111111-0000-4000-8000-000000000005'::uuid, '33333333-0000-4000-8000-000000000005'::uuid, 260, 'New York, NY', 12000, 96000, 'may_proceed', null),
  (15, '11111111-0000-4000-8000-000000000005'::uuid, '33333333-0000-4000-8000-000000000005'::uuid, 100, 'New York, NY', 12000, 98000, 'detained', null)
) as x(n, s, p, d, port, kg, usd, disp, ch);

-- COA results graded against specs
insert into public.coa_results (organization_id, supplier_id, product_id, lot_number, test_date, lab_name, test_type, values_json, status, failures_json, qi_reviewed_by, qi_reviewed_at) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000004', '33333333-0000-4000-8000-000000000004', 'Q-2611', current_date - 20, 'SGS del Peru', 'Release',
   '[{"parameter":"Moisture","value":11.8,"unit":"%"},{"parameter":"Saponin","value":0.04,"unit":"%"}]', 'pass', '[]', 'a0000000-0000-4000-8000-0000000000a2', now() - interval '19 days');

-- CAPA for the Malabar warning letter, with tasks and a supplier response
insert into public.capa_records (id, organization_id, supplier_id, product_id, alert_id, source_type, severity, title, issue_description, containment, affected_lots, root_cause, status, owner_id, due_date, opened_by, opened_at) values
  ('77777777-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000005', '33333333-0000-4000-8000-000000000005', '66666666-0000-4000-8000-000000000002',
   'fda_finding', 'critical', 'Warning Letter: Salmonella in ground black pepper',
   'FDA Warning Letter cites Salmonella findings and inadequate validation of the steam sterilization step.',
   'All Malabar pepper on hold; open POs suspended.', 'L14, L15',
   'Preliminary: sterilizer temperature probe out of calibration since Q2.', 'in_progress', 'a0000000-0000-4000-8000-0000000000a2', current_date + 21, 'a0000000-0000-4000-8000-0000000000a2', now() - interval '68 days');
insert into public.capa_tasks (organization_id, capa_id, title, assignee_id, due_date, is_done, done_at) values
  ('a0000000-0000-4000-8000-000000000001', '77777777-0000-4000-8000-000000000001', 'Obtain supplier root-cause report and revalidation data', 'a0000000-0000-4000-8000-0000000000a2', current_date - 10, true, now() - interval '12 days'),
  ('a0000000-0000-4000-8000-000000000001', '77777777-0000-4000-8000-000000000001', 'Commission independent onsite audit', 'a0000000-0000-4000-8000-0000000000a2', current_date + 14, false, null),
  ('a0000000-0000-4000-8000-000000000001', '77777777-0000-4000-8000-000000000001', 'Test 3 consecutive lots (n=60) before release', 'a0000000-0000-4000-8000-0000000000a1', current_date + 21, false, null);
insert into public.capa_updates (organization_id, capa_id, update_type, body, supplier_contact, author_id, created_at) values
  ('a0000000-0000-4000-8000-000000000001', '77777777-0000-4000-8000-000000000001', 'supplier_response', 'Supplier replaced the sterilizer RTD probe and submitted revalidation runs (3 x 121°C, log reduction 5.2).', 'Anil Menon', 'a0000000-0000-4000-8000-0000000000a2', now() - interval '12 days');

-- Holds
insert into public.lot_holds (organization_id, supplier_id, product_id, scope, lot_number, reason, capa_id, status, held_by) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000002', null, 'supplier', null, 'Import Alert 16-129 (DWPE) - no shipments until removed from the alert', null, 'held', 'qi@harborvine.test'),
  ('a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000005', '33333333-0000-4000-8000-000000000005', 'lot', 'L15', 'Detained at entry; Warning Letter CAPA open', '77777777-0000-4000-8000-000000000001', 'held', 'qi@harborvine.test');

insert into public.supplier_change_events (organization_id, supplier_id, change_type, description, effective_date, logged_by) values
  ('a0000000-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000003', 'facility', 'Added Tancítaro packhouse as second packing site', current_date - 40, 'qi@harborvine.test');

insert into public.notifications (organization_id, title, body, severity, created_at) values
  ('a0000000-0000-4000-8000-000000000001', 'Mekong Delta Seafood JSC: 1 new FDA finding', 'Import Alert 16-129 listing (DWPE)', 'critical', now() - interval '79 days'),
  ('a0000000-0000-4000-8000-000000000001', 'Malabar Spice Processors Pvt. Ltd.: 1 new FDA finding', 'FDA Warning Letter', 'critical', now() - interval '69 days');

insert into public.monitor_runs (organization_id, trigger_source, started_at, finished_at, status, suppliers_checked, new_events, alerts_created) values
  ('a0000000-0000-4000-8000-000000000001', 'cron', now() - interval '1 day', now() - interval '1 day' + interval '41 seconds', 'succeeded', 5, 0, 0);

-- ---------------------------------------------------------------------------
-- Org B (tenant-isolation demo)
-- ---------------------------------------------------------------------------
insert into public.suppliers (id, organization_id, name, country, address, supplier_type, fei_number, fda_reg_status, approval_status, import_alert_checked_at, last_checked_at) values
  ('22222222-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Salmones del Sur SpA', 'CL', 'Ruta 5 Sur km 1020, Puerto Montt, Chile', 'manufacturer', '3003120987', 'Active', 'approved', now() - interval '10 days', now() - interval '1 day'),
  ('22222222-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Siam Coconut Co., Ltd.', 'TH', '88 Moo 4, Ban Phaeo, Samut Sakhon, Thailand', 'manufacturer', '3007659940', 'Active', 'pending', null, now() - interval '1 day');
insert into public.products (id, organization_id, supplier_id, name, fda_product_code, hazard_category, is_rte, controlled_by, fsvp_pathway, link_status) values
  ('33333333-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000001', 'Atlantic salmon fillets, frozen', '16A--20', 'seafood', false, 'supplier', 'full', 'approved'),
  ('33333333-0000-4000-8000-0000000000b2', 'b0000000-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000002', 'Coconut milk, canned 400 ml', '25J--10', 'low_acid_canned', true, 'supplier', 'full', 'pending');
insert into public.compliance_documents (organization_id, supplier_id, doc_type, title, file_url, issue_date, expiry_date, certifying_body, gfsi_scheme, audit_grade, status, confirmed_by, confirmed_at) values
  ('b0000000-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000001', 'gfsi_certificate', 'BRCGS certificate', 'b0000000-0000-4000-8000-000000000001/22222222-0000-4000-8000-000000000001/brc.pdf', current_date - 100, current_date + 265, 'LRQA Chile', 'BRCGS', 'A', 'active', 'b0000000-0000-4000-8000-0000000000b2', now());
insert into public.regulatory_alerts (organization_id, supplier_id, alert_type, fda_reference_id, title, summary, severity, match_basis) values
  ('b0000000-0000-4000-8000-000000000001', '22222222-0000-4000-8000-000000000002', 'inspection_vai', 'MOCK-INS-TH-9901', 'FDA inspection classified VAI', 'Thermal process records incomplete', 'medium', 'fei');

-- ---------------------------------------------------------------------------
-- Supplier discovery catalogue (shared, fictional)
-- ---------------------------------------------------------------------------
insert into public.discovery_listings (company_name, country, city, product_categories, products, gfsi_certifications, certification_grades, fei_number, fda_registered, import_alert_history, annual_capacity, export_markets, description) values
  ('Costa Verde Olive Cooperative', 'ES', 'Jaén', '{oils_fats}', '{Extra virgin olive oil,Pomace oil}', '{BRCGS,IFS}', '{"BRCGS":"AA","IFS":"Higher level"}', '3018800421', true, false, '9,000 t/yr', '{US,EU,JP}', 'Cooperative of 1,400 growers; PDO Sierra de Segura.'),
  ('Peloponnese Gold S.A.', 'GR', 'Kalamata', '{oils_fats}', '{Extra virgin olive oil,Kalamata olives}', '{FSSC_22000}', '{}', '3017733102', true, false, '4,500 t/yr', '{US,EU}', 'Single-estate and blended EVOO; organic line.'),
  ('Olivar del Sur', 'CL', 'Talca', '{oils_fats}', '{Extra virgin olive oil}', '{SQF}', '{"SQF":"Excellent"}', null, true, false, '2,000 t/yr', '{US,BR}', 'Southern-hemisphere harvest offsets EU season.'),
  ('Ecuador Pacific Shrimp S.A.', 'EC', 'Guayaquil', '{seafood}', '{Whiteleg shrimp HOSO,Cooked peeled shrimp}', '{BRCGS}', '{"BRCGS":"AA"}', '3016620190', true, false, '30,000 t/yr', '{US,EU,CN}', 'ASC-certified farms; antibiotic-free program with lot testing.'),
  ('Andhra Aqua Exports Pvt. Ltd.', 'IN', 'Bhimavaram', '{seafood}', '{Vannamei shrimp, frozen}', '{BRCGS}', '{"BRCGS":"A"}', '3015530811', true, true, '18,000 t/yr', '{US,EU}', 'BAP 4-star; past refusal history resolved 2022.'),
  ('Siam Seafood Processing PCL', 'TH', 'Samut Sakhon', '{seafood}', '{Cooked shrimp ring,Breaded shrimp}', '{BRCGS,IFS}', '{"BRCGS":"AA"}', '3014409928', true, false, '22,000 t/yr', '{US,JP,EU}', 'Ready-to-eat shrimp with environmental monitoring program.'),
  ('Agrícola Sierra Hass', 'MX', 'Tancítaro', '{fresh_produce}', '{Hass avocados}', '{PrimusGFS,GLOBALG_A_P}', '{"PrimusGFS":"98%"}', '3013301447', true, false, '60,000 t/yr', '{US,CA,JP}', 'APHIS-approved orchards and packhouse.'),
  ('Paltas del Norte S.A.C.', 'PE', 'Olmos', '{fresh_produce}', '{Hass avocados,Blueberries}', '{GLOBALG_A_P,BRCGS}', '{"BRCGS":"A"}', '3012109834', true, false, '25,000 t/yr', '{US,EU}', 'Counter-seasonal avocado supply (Apr–Sep).'),
  ('Altiplano Quinoa Real S.R.L.', 'BO', 'Oruro', '{grains_cereals}', '{Royal quinoa white,Red quinoa,Quinoa flakes}', '{FSSC_22000}', '{}', null, true, false, '6,000 t/yr', '{US,EU}', 'Organic and Fairtrade certified.'),
  ('Andean Superfoods S.A.C.', 'PE', 'Arequipa', '{grains_cereals}', '{Quinoa,Chia,Kiwicha}', '{SQF}', '{"SQF":"Excellent"}', '3014992201', true, false, '8,000 t/yr', '{US,CA}', 'Optical sorting and saponin-free washing.'),
  ('Kerala Spice Board Co-op', 'IN', 'Kochi', '{spices}', '{Black pepper,Cardamom,Turmeric}', '{FSSC_22000}', '{}', '3011458827', true, false, '3,500 t/yr', '{US,EU,ME}', 'Validated steam sterilization (5-log Salmonella).'),
  ('Saigon Pepper Processing JSC', 'VN', 'Binh Duong', '{spices}', '{Black pepper,White pepper}', '{BRCGS}', '{"BRCGS":"A"}', '3016671230', true, false, '10,000 t/yr', '{US,EU}', 'ASTA-cleaned pepper with steam treatment.'),
  ('Anadolu Kuru Meyve', 'TR', 'Malatya', '{dried_fruits}', '{Dried apricots,Dried figs}', '{BRCGS,IFS}', '{"BRCGS":"AA"}', '3015209981', true, false, '12,000 t/yr', '{US,EU}', 'Aflatoxin-sorted figs; sulphured and unsulphured apricots.'),
  ('Izmir Fig Growers Union', 'TR', 'Aydın', '{dried_fruits}', '{Dried figs,Fig paste}', '{IFS}', '{"IFS":"Higher level"}', null, true, false, '7,000 t/yr', '{US,EU}', 'UV aflatoxin sorting line.'),
  ('Mekong Rice & Grain Co.', 'VN', 'Can Tho', '{grains_cereals}', '{Jasmine rice,Broken rice}', '{BRCGS}', '{"BRCGS":"B"}', '3013388104', true, false, '50,000 t/yr', '{US,AF}', 'Rice milling and sortex.'),
  ('Patagonia Seafoods S.A.', 'CL', 'Puerto Montt', '{seafood}', '{Atlantic salmon fillets,Smoked salmon}', '{BRCGS,IFS}', '{"BRCGS":"AA"}', '3012777105', true, false, '40,000 t/yr', '{US,BR,JP}', 'Listeria environmental monitoring for smoked RTE line.'),
  ('Thai Coconut Industries Co.', 'TH', 'Ratchaburi', '{low_acid_canned}', '{Coconut milk,Coconut cream}', '{BRCGS}', '{"BRCGS":"A"}', '3011902276', true, false, '30,000 t/yr', '{US,EU}', 'FCE/SID filed thermal processes (21 CFR 113).'),
  ('Sicilia Conserve S.r.l.', 'IT', 'Catania', '{acidified_foods,low_acid_canned}', '{Tomato passata,Artichokes in oil}', '{IFS,BRCGS}', '{"IFS":"Higher level"}', '3014550098', true, false, '15,000 t/yr', '{US,EU}', 'Acidified foods with FDA process filings.');

-- ---------------------------------------------------------------------------
-- Risk scores as computed by core/risk-scoring.ts for the data above
-- (tests/integration/seed.test.ts fails if these drift from the algorithm).
-- The full breakdown is computed on first view / next monitor run.
-- ---------------------------------------------------------------------------
update public.suppliers s set risk_score = v.score, risk_tier = v.tier::public.risk_tier, status = v.status::public.supplier_status, risk_computed_at = now()
from (values
  ('11111111-0000-4000-8000-000000000001'::uuid, 9.8,  'Low',      'Compliant'),
  ('11111111-0000-4000-8000-000000000002'::uuid, 75.0, 'Critical', 'High_Risk'),
  ('11111111-0000-4000-8000-000000000003'::uuid, 35.0, 'Medium',   'Action_Required'),
  ('11111111-0000-4000-8000-000000000004'::uuid, 9.3,  'Low',      'Compliant'),
  ('11111111-0000-4000-8000-000000000005'::uuid, 73.3, 'High',     'High_Risk'),
  ('11111111-0000-4000-8000-000000000006'::uuid, 47.8, 'Medium',   'Action_Required'),
  ('22222222-0000-4000-8000-000000000001'::uuid, 34.5, 'Medium',   'Action_Required'),
  ('22222222-0000-4000-8000-000000000002'::uuid, 57.8, 'High',     'High_Risk')
) as v(id, score, tier, status)
where s.id = v.id;

commit;
