-- Vettly export for the monthly supplier report.
-- Run in the Supabase SQL editor (project: vics-fsvp-monitor) and save the single
-- JSON value it returns as e.g. data/vettly_export_YYYY-MM-DD.json.
-- Contact names, emails and phone numbers are deliberately not exported.
select json_build_object(
  'exported_at', now(),
  'suppliers', (select json_agg(t) from (
      select id, name, country, fei_number, duns, fsvp_status, risk_level, supplier_type,
             last_evaluation_date, next_evaluation_due, last_checked_at,
             reevaluation_required, reevaluation_reason, reevaluation_since,
             import_alert_checked_at, archived_at, hidden_at, created_at
      from suppliers order by name) t),
  'facilities', (select json_agg(t) from (
      select id, supplier_id, name, city, country, fei_number, archived_at
      from supplier_facilities) t),
  'fda_events', (select json_agg(t) from (
      select id, supplier_id, source, external_id, event_date, classification, summary, url,
             needs_match_review, match_rejected, reviewed_by, reviewed_at, first_seen_at
      from fda_events order by event_date desc nulls last) t),
  'alerts', (select json_agg(t) from (
      select id, supplier_id, event_id, severity, kind, title, status,
             acknowledged_at, created_at, due_on
      from alerts order by created_at) t),
  'monitor_runs', (select json_agg(t) from (
      select * from monitor_runs order by started_at) t),
  'health_checks', (select json_agg(t) from (
      select id, checked_at, status, checks from health_checks order by checked_at) t)
);
