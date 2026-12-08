-- =============================================================================
-- Row-Level Security: strict tenant isolation on organization_id
-- -----------------------------------------------------------------------------
-- Matrix (authenticated users; anon gets nothing; service_role bypasses RLS):
--   read            : same organization (all roles, incl. Viewer)
--   insert / update : same organization AND role in (Admin, Qualified_Individual)
--   delete          : Admin only, and only where the table allows deletion at all
--   special cases are listed below the generic loop.
-- Tests: tests/integration/rls.test.ts proves every table denies cross-tenant
-- read and write.
-- =============================================================================

-- Least privilege at the GRANT level too (defence in depth).
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon;
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Generic tenant tables
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'suppliers', 'supplier_facilities', 'products', 'product_specs', 'organization_procedures',
    'fsvp_plans', 'supplier_evaluations', 'supplier_change_events', 'supplier_upload_tokens',
    'compliance_documents', 'verification_activities', 'fda_events', 'shipments',
    'regulatory_alerts', 'capa_records', 'capa_tasks', 'coa_results', 'lot_holds',
    'discovery_shortlist'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy tenant_select on public.%I for select to authenticated
                      using (organization_id = (select private.current_org_id()))$p$, t);
    execute format($p$create policy tenant_insert on public.%I for insert to authenticated
                      with check (organization_id = (select private.current_org_id()) and (select private.can_write()))$p$, t);
    execute format($p$create policy tenant_update on public.%I for update to authenticated
                      using (organization_id = (select private.current_org_id()) and (select private.can_write()))
                      with check (organization_id = (select private.current_org_id()) and (select private.can_write()))$p$, t);
    execute format($p$create policy tenant_delete on public.%I for delete to authenticated
                      using (organization_id = (select private.current_org_id()) and (select private.is_admin()))$p$, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- organizations: read own; Admin edits own; no insert/delete from clients
-- ---------------------------------------------------------------------------
alter table public.organizations enable row level security;
create policy org_select on public.organizations for select to authenticated
  using (id = (select private.current_org_id()));
create policy org_update on public.organizations for update to authenticated
  using (id = (select private.current_org_id()) and (select private.is_admin()))
  with check (id = (select private.current_org_id()) and (select private.is_admin()));

-- ---------------------------------------------------------------------------
-- users: read own org; self or Admin may update (column rules in guard_user)
-- Inserts come from the auth trigger / admin API (service role).
-- ---------------------------------------------------------------------------
alter table public.users enable row level security;
create policy users_select on public.users for select to authenticated
  using (organization_id = (select private.current_org_id()));
create policy users_update on public.users for update to authenticated
  using (organization_id = (select private.current_org_id()) and (id = auth.uid() or (select private.is_admin())))
  with check (organization_id = (select private.current_org_id()) and (id = auth.uid() or (select private.is_admin())));

-- ---------------------------------------------------------------------------
-- capa_updates: append-only (select + insert)
-- ---------------------------------------------------------------------------
alter table public.capa_updates enable row level security;
create policy capa_updates_select on public.capa_updates for select to authenticated
  using (organization_id = (select private.current_org_id()));
create policy capa_updates_insert on public.capa_updates for insert to authenticated
  with check (organization_id = (select private.current_org_id()) and (select private.can_write())
              and author_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Read-only to tenants (written by server jobs with the service role)
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['document_expiry_notifications', 'monitor_runs',
                           'netsuite_sync_runs', 'audit_trail'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format($p$create policy tenant_select on public.%I for select to authenticated
                      using (organization_id = (select private.current_org_id()))$p$, t);
  end loop;
end $$;
revoke insert, update, delete on public.audit_trail, public.document_expiry_notifications,
  public.monitor_runs, public.netsuite_sync_runs from authenticated;

-- notifications: own org; broadcast or addressed to me; I can mark read
alter table public.notifications enable row level security;
create policy notifications_select on public.notifications for select to authenticated
  using (organization_id = (select private.current_org_id()) and (user_id is null or user_id = auth.uid()));
create policy notifications_update on public.notifications for update to authenticated
  using (organization_id = (select private.current_org_id()) and (user_id is null or user_id = auth.uid()))
  with check (organization_id = (select private.current_org_id()));
revoke insert, delete on public.notifications from authenticated;

-- discovery_listings: shared read-only catalogue
alter table public.discovery_listings enable row level security;
create policy discovery_read on public.discovery_listings for select to authenticated using (true);
revoke insert, update, delete on public.discovery_listings from authenticated;

-- Signing / verification RPCs
revoke all on function public.sign_fsvp_plan(uuid, text) from public, anon;
grant execute on function public.sign_fsvp_plan(uuid, text) to authenticated;
revoke all on function public.sign_supplier_evaluation(uuid, text) from public, anon;
grant execute on function public.sign_supplier_evaluation(uuid, text) to authenticated;
revoke all on function public.verify_audit_chain(uuid) from public, anon;
grant execute on function public.verify_audit_chain(uuid) to authenticated, service_role;
revoke all on function public.release_holds(uuid, uuid, text) from public, anon;
grant execute on function public.release_holds(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private bucket, first path segment must be the caller's org id
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('compliance-docs', 'compliance-docs', false, 26214400,
        array['application/pdf', 'image/jpeg', 'image/png',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword',
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel'])
on conflict (id) do nothing;

create policy docs_bucket_select on storage.objects for select to authenticated
  using (bucket_id = 'compliance-docs'
         and (storage.foldername(name))[1] = (select private.current_org_id())::text);
create policy docs_bucket_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'compliance-docs'
              and (storage.foldername(name))[1] = (select private.current_org_id())::text
              and (select private.can_write()));
-- No update/delete policies: uploaded evidence is immutable (21 CFR 1.510 retention).
