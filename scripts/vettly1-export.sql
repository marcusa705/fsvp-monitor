-- Run in the Vettly 1 Supabase SQL editor (read-only). Save the single JSON value it returns
-- as vettly1-export.json and pass it to scripts/migrate-from-vettly1.ts.
-- The file contains real supplier data: keep it private and delete it after migrating.
select jsonb_build_object(
  'exported_at', now(),
  'companies',           coalesce((select jsonb_agg(to_jsonb(t)) from public.companies t), '[]'),
  'staff',               coalesce((select jsonb_agg(to_jsonb(t)) from public.staff t), '[]'),
  'suppliers',           coalesce((select jsonb_agg(to_jsonb(t)) from public.suppliers t), '[]'),
  'supplier_facilities', coalesce((select jsonb_agg(to_jsonb(t)) from public.supplier_facilities t), '[]'),
  'fda_events',          coalesce((select jsonb_agg(to_jsonb(t)) from public.fda_events t), '[]'),
  'alerts',              coalesce((select jsonb_agg(to_jsonb(t)) from public.alerts t), '[]'),
  'monitor_runs',        coalesce((select jsonb_agg(to_jsonb(t)) from public.monitor_runs t), '[]'),
  'audit_trail_events',  coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from public.audit_trail_events t), '[]'),
  'other_counts', jsonb_build_object(
    'supplier_foods', (select count(*) from public.supplier_foods),
    'supplier_documents', (select count(*) from public.supplier_documents),
    'fsvp_evaluations', (select count(*) from public.fsvp_evaluations),
    'hazard_analyses', (select count(*) from public.hazard_analyses),
    'hazard_rows', (select count(*) from public.hazard_rows),
    'verification_activities', (select count(*) from public.verification_activities),
    'corrective_actions', (select count(*) from public.corrective_actions),
    'qualified_individuals', (select count(*) from public.qualified_individuals),
    'items', (select count(*) from public.items),
    'item_specs', (select count(*) from public.item_specs),
    'coa_results', (select count(*) from public.coa_results),
    'lot_holds', (select count(*) from public.lot_holds),
    'customer_assurances', (select count(*) from public.customer_assurances),
    'document_requests', (select count(*) from public.document_requests),
    'document_pairs', (select count(*) from public.document_pairs),
    'shipment_checks', (select count(*) from public.shipment_checks),
    'supplier_change_events', (select count(*) from public.supplier_change_events),
    'fsvp_procedures', (select count(*) from public.fsvp_procedures),
    'email_settings', (select count(*) from public.email_settings),
    'email_log', (select count(*) from public.email_log),
    'health_checks', (select count(*) from public.health_checks),
    'netsuite_sync_runs', (select count(*) from public.netsuite_sync_runs),
    'company_setup_items', (select count(*) from public.company_setup_items),
    'staff_companies', (select count(*) from public.staff_companies)
  )
) as vettly1_export;
