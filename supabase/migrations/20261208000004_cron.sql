-- =============================================================================
-- Scheduled Edge Functions (pg_cron + pg_net), guarded so local/test databases
-- without these extensions still migrate cleanly.
--
-- Before this does anything in a hosted project, store two Vault secrets:
--   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--   select vault.create_secret('<same value as the CRON_SECRET function secret>', 'cron_secret');
-- Schedules (UTC):
--   fsvp-monitor               06:17 daily   FDA cross-reference + alert rules
--   document-expiry-escalation 11:43 daily   60/30/7-day expiry escalation (in-app; email hook)
-- =============================================================================
do $outer$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'pg_cron/pg_net not available: skipping schedules (expected in local tests)';
    return;
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  create or replace function private.invoke_edge_function(p_name text, p_body jsonb)
  returns bigint language plpgsql security definer set search_path = '' as $fn$
  declare
    v_url text; v_secret text;
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
    if v_url is null or v_secret is null then
      raise warning 'Vault secrets project_url / cron_secret missing; % not invoked', p_name;
      return null;
    end if;
    return net.http_post(
      url := v_url || '/functions/v1/' || p_name,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      body := p_body,
      timeout_milliseconds := 150000);
  end $fn$;
  revoke all on function private.invoke_edge_function(text, jsonb) from public, authenticated, anon;

  perform cron.schedule('vettly-fsvp-monitor', '17 6 * * *',
    $$select private.invoke_edge_function('fsvp-monitor', '{"trigger":"cron"}'::jsonb)$$);
  perform cron.schedule('vettly-expiry-escalation', '43 11 * * *',
    $$select private.invoke_edge_function('document-expiry-escalation', '{}'::jsonb)$$);
end $outer$;
