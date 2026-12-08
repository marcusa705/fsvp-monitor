-- =============================================================================
-- Security helpers, integrity guards, QI signing, audit trail, views
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Identity helpers (SECURITY DEFINER so policies can read users without recursion)
-- ---------------------------------------------------------------------------
create or replace function private.current_org_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select u.organization_id from public.users u where u.id = auth.uid() and u.is_active
$$;

create or replace function private.my_role()
returns public.user_role language sql stable security definer set search_path = '' as $$
  select u.role from public.users u where u.id = auth.uid() and u.is_active
$$;

create or replace function private.can_write()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.role in ('Admin', 'Qualified_Individual')
                   from public.users u where u.id = auth.uid() and u.is_active), false)
$$;

create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select u.role = 'Admin' from public.users u where u.id = auth.uid() and u.is_active), false)
$$;

-- A user may sign FSVP records if they are a Qualified Individual, or an Admin
-- designated as QI, AND their 1.503 qualification basis is on file.
create or replace function private.can_sign()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (u.role = 'Qualified_Individual' or (u.role = 'Admin' and u.qi_designated))
           and coalesce(trim(u.qi_credentials ->> 'basis'), '') <> ''
    from public.users u where u.id = auth.uid() and u.is_active), false)
$$;

-- True when the statement comes from a browser/API user rather than the
-- service role, a SECURITY DEFINER function or a migration.
create or replace function private.is_client()
returns boolean language sql stable set search_path = '' as $$
  select current_user in ('authenticated', 'anon')
$$;

grant usage on schema private to authenticated, service_role;
grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Guard: server-computed supplier fields (risk + compliance status)
-- ---------------------------------------------------------------------------
create or replace function private.guard_supplier()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not private.is_client() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.risk_score := null; new.risk_tier := null; new.risk_breakdown_json := null;
    new.risk_computed_at := null; new.status := 'Pending';
    new.fei_candidates := null; new.fei_candidates_at := null; new.last_checked_at := null;
    return new;
  end if;
  if (new.risk_score, new.risk_tier, new.risk_breakdown_json, new.risk_computed_at, new.status, new.last_checked_at)
     is distinct from
     (old.risk_score, old.risk_tier, old.risk_breakdown_json, old.risk_computed_at, old.status, old.last_checked_at) then
    raise exception using errcode = '42501',
      message = 'Risk score and compliance status are computed by the server and cannot be edited directly';
  end if;
  if new.approval_status is distinct from old.approval_status and new.approval_status = 'approved' then
    new.approved_at := now();
    new.approved_by := auth.uid();
  end if;
  return new;
end $$;
create trigger suppliers_guard before insert or update on public.suppliers
  for each row execute function private.guard_supplier();

-- ---------------------------------------------------------------------------
-- Guard: users — only Admins change role/activation; nobody moves tenants
-- ---------------------------------------------------------------------------
create or replace function private.guard_user()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not private.is_client() then return new; end if;
  if new.organization_id is distinct from old.organization_id or new.id is distinct from old.id then
    raise exception using errcode = '42501', message = 'Users cannot be moved between organizations';
  end if;
  if (new.role, new.is_active, new.qi_designated, new.email) is distinct from (old.role, old.is_active, old.qi_designated, old.email)
     and not private.is_admin() then
    raise exception using errcode = '42501', message = 'Only an Admin can change roles, QI designation or access';
  end if;
  if old.id = auth.uid() and new.role is distinct from old.role then
    raise exception using errcode = '42501', message = 'You cannot change your own role';
  end if;
  return new;
end $$;
create trigger users_guard before update on public.users
  for each row execute function private.guard_user();

-- ---------------------------------------------------------------------------
-- Guard: FSVP plans — signed/superseded plans are immutable; signing only via RPC
-- ---------------------------------------------------------------------------
create or replace function private.guard_fsvp_plan()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not private.is_client() then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception using errcode = '42501', message = 'Signed FSVP plans are permanent records and cannot be deleted';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.qi_signed_by is not null or new.qi_signed_at is not null or new.signature_hash is not null then
      raise exception using errcode = '42501', message = 'Plans are created as drafts and signed with sign_fsvp_plan()';
    end if;
    new.created_by := auth.uid();
    return new;
  end if;
  if old.status <> 'draft' then
    raise exception using errcode = '42501', message = 'This plan is signed and immutable. Create a new version instead.';
  end if;
  if new.status <> 'draft' or new.qi_signed_by is not null or new.qi_signed_at is not null or new.signature_hash is not null then
    raise exception using errcode = '42501', message = 'Plans can only be signed with sign_fsvp_plan()';
  end if;
  return new;
end $$;
create trigger fsvp_plans_guard before insert or update or delete on public.fsvp_plans
  for each row execute function private.guard_fsvp_plan();

-- ---------------------------------------------------------------------------
-- Guard: supplier evaluations — signing only via RPC; signed ones can only be voided
-- ---------------------------------------------------------------------------
create or replace function private.guard_evaluation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not private.is_client() then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    raise exception using errcode = '42501', message = 'Evaluations are never deleted; void them with a reason';
  end if;
  if tg_op = 'INSERT' then
    if new.qi_signed_by is not null or new.qi_signed_at is not null or new.signature_hash is not null then
      raise exception using errcode = '42501', message = 'Evaluations are signed with sign_supplier_evaluation()';
    end if;
    new.created_by := auth.uid();
    return new;
  end if;
  if (new.qi_signed_by, new.qi_signed_at, new.signature_hash) is distinct from (old.qi_signed_by, old.qi_signed_at, old.signature_hash) then
    raise exception using errcode = '42501', message = 'Evaluations are signed with sign_supplier_evaluation()';
  end if;
  if old.qi_signed_at is not null then
    -- Only the void fields may change on a signed evaluation, and only once.
    if old.voided_at is not null
       or (to_jsonb(new) - 'voided_at' - 'voided_by' - 'void_reason') <> (to_jsonb(old) - 'voided_at' - 'voided_by' - 'void_reason') then
      raise exception using errcode = '42501', message = 'A signed evaluation is immutable; it can only be voided with a reason';
    end if;
  end if;
  return new;
end $$;
create trigger evaluations_guard before insert or update or delete on public.supplier_evaluations
  for each row execute function private.guard_evaluation();

-- ---------------------------------------------------------------------------
-- Guard: compliance documents — human confirmation is server-stamped; AI output
-- is write-once; confirmed records are immutable except supersede/void/translation.
-- ---------------------------------------------------------------------------
create or replace function private.guard_document()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not private.is_client() then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    raise exception using errcode = '42501', message = 'Compliance documents are retained (21 CFR 1.510); void instead of deleting';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'pending_review' then
      raise exception using errcode = '42501', message = 'New documents start in pending_review and must be confirmed by a person';
    end if;
    new.confirmed_by := null; new.confirmed_at := null; new.uploaded_by := auth.uid();
    return new;
  end if;
  if old.ai_extracted_metadata_json is not null
     and new.ai_extracted_metadata_json is distinct from old.ai_extracted_metadata_json then
    raise exception using errcode = '42501', message = 'AI extraction output is write-once (kept for the audit trail)';
  end if;
  if old.status = 'pending_review' and new.status = 'active' then
    new.confirmed_by := auth.uid();
    new.confirmed_at := now();
  elsif (new.confirmed_by, new.confirmed_at) is distinct from (old.confirmed_by, old.confirmed_at) then
    raise exception using errcode = '42501', message = 'Confirmation is recorded by the server';
  end if;
  if old.status in ('active', 'superseded', 'rejected') then
    if (new.doc_type, new.file_url, new.file_sha256, new.issue_date, new.expiry_date, new.certifying_body,
        new.facility_name, new.audit_score, new.audit_grade, new.gfsi_scheme, new.supplier_id, new.product_id)
       is distinct from
       (old.doc_type, old.file_url, old.file_sha256, old.issue_date, old.expiry_date, old.certifying_body,
        old.facility_name, old.audit_score, old.audit_grade, old.gfsi_scheme, old.supplier_id, old.product_id) then
      raise exception using errcode = '42501',
        message = 'A confirmed document is a permanent record; upload a new version to correct it';
    end if;
    if not (new.status = old.status or (old.status = 'active' and new.status = 'superseded')) then
      raise exception using errcode = '42501', message = 'Invalid document status change';
    end if;
  end if;
  return new;
end $$;
create trigger documents_guard before insert or update or delete on public.compliance_documents
  for each row execute function private.guard_document();

-- ---------------------------------------------------------------------------
-- Guard: alerts — resolution / acknowledgement stamped by the server
-- ---------------------------------------------------------------------------
create or replace function private.guard_alert()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not private.is_client() then return new; end if;
  if tg_op = 'UPDATE' then
    if (new.alert_type, new.fda_reference_id, new.severity, new.supplier_id, new.event_id, new.created_at)
       is distinct from (old.alert_type, old.fda_reference_id, old.severity, old.supplier_id, old.event_id, old.created_at) then
      raise exception using errcode = '42501', message = 'Alert facts come from FDA data and cannot be edited';
    end if;
    if new.status = 'acknowledged' and old.status = 'open' then
      new.acknowledged_by := auth.uid(); new.acknowledged_at := now();
    end if;
    if new.status = 'resolved' and old.status <> 'resolved' then
      new.resolved_by := auth.uid(); new.resolved_at := now();
    elsif new.status <> 'resolved' then
      new.resolved_by := null; new.resolved_at := null;
    end if;
  end if;
  return new;
end $$;
create trigger alerts_guard before insert or update on public.regulatory_alerts
  for each row execute function private.guard_alert();

-- ---------------------------------------------------------------------------
-- Guard: CAPA — closing needs a signing-capable QI and every task done
-- ---------------------------------------------------------------------------
create or replace function private.guard_capa()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '42501', message = 'CAPA records are never deleted; void them with a reason';
  end if;
  if tg_op = 'INSERT' then
    if private.is_client() then new.opened_by := auth.uid(); end if;
    return new;
  end if;
  if old.status = 'closed' and private.is_client() then
    raise exception using errcode = '42501', message = 'A closed CAPA is a permanent record';
  end if;
  if new.status = 'closed' and old.status <> 'closed' then
    if private.is_client() and not private.can_sign() then
      raise exception using errcode = '42501', message = 'Only a Qualified Individual can close a CAPA';
    end if;
    if exists (select 1 from public.capa_tasks t where t.capa_id = new.id and not t.is_done) then
      raise exception using errcode = '23514', message = 'All CAPA tasks must be done before closing';
    end if;
    if private.is_client() then
      new.closed_by := auth.uid();
      new.closed_at := now();
    end if;
  end if;
  return new;
end $$;
create trigger capa_guard before insert or update or delete on public.capa_records
  for each row execute function private.guard_capa();

-- Append-only tables (applies to every role, service role included).
create or replace function private.deny_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = '42501', message = format('%s is append-only', tg_table_name);
end $$;
create trigger capa_updates_append_only before update or delete on public.capa_updates
  for each row execute function private.deny_mutation();

-- ---------------------------------------------------------------------------
-- Hash-chained audit trail
-- ---------------------------------------------------------------------------
create or replace function private.audit_entry_hash(
  p_prev text, p_org uuid, p_actor uuid, p_actor_label text, p_entity_type text, p_entity_id text,
  p_action text, p_before jsonb, p_after jsonb, p_metadata jsonb, p_created_at timestamptz)
returns text language sql immutable security definer set search_path = '' as $$
  select encode(extensions.digest(convert_to(concat_ws('|',
    coalesce(p_prev, 'GENESIS'), p_org::text, coalesce(p_actor::text, ''), coalesce(p_actor_label, ''),
    p_entity_type, coalesce(p_entity_id, ''), p_action,
    coalesce(p_before::text, ''), coalesce(p_after::text, ''), coalesce(p_metadata::text, '{}'),
    to_char(p_created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')
  ), 'UTF8'), 'sha256'), 'hex')
$$;

create or replace function private.audit_chain_before_insert()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_prev text;
begin
  -- Serialize writers per tenant so the chain is linear.
  perform pg_advisory_xact_lock(hashtextextended('audit:' || new.organization_id::text, 0));
  select a.entry_hash into v_prev from public.audit_trail a
   where a.organization_id = new.organization_id order by a.id desc limit 1;
  new.created_at := clock_timestamp();
  new.prev_hash := v_prev;
  new.entry_hash := private.audit_entry_hash(v_prev, new.organization_id, new.actor_id, new.actor_label,
    new.entity_type, new.entity_id, new.action, new.before_json, new.after_json, new.metadata, new.created_at);
  return new;
end $$;
create trigger audit_chain before insert on public.audit_trail
  for each row execute function private.audit_chain_before_insert();
create trigger audit_append_only before update or delete on public.audit_trail
  for each row execute function private.deny_mutation();

create or replace function private.write_audit(
  p_org uuid, p_entity_type text, p_entity_id text, p_action text,
  p_before jsonb, p_after jsonb, p_metadata jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_label text;
  v_role text;
begin
  select u.email, u.role::text into v_label, v_role from public.users u where u.id = v_uid;
  insert into public.audit_trail (organization_id, actor_id, actor_label, actor_role, entity_type, entity_id,
                                  action, before_json, after_json, metadata, entry_hash)
  values (p_org, v_uid, coalesce(v_label, case when v_uid is null then 'system' end), coalesce(v_role, current_user::text),
          p_entity_type, p_entity_id, p_action, p_before, p_after, coalesce(p_metadata, '{}'::jsonb), 'pending');
end $$;

-- Generic row-change trigger: diff-only after-image for updates keeps the log readable.
create or replace function private.audit_row_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_org uuid := coalesce((v_row ->> 'organization_id')::uuid,
                         case when tg_table_name = 'organizations' then (v_row ->> 'id')::uuid end);
  v_changed jsonb;
begin
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(k, v_new -> k), '{}'::jsonb) into v_changed
      from jsonb_object_keys(v_new) k
     where (v_new -> k) is distinct from (v_old -> k) and k not in ('updated_at');
    if v_changed = '{}'::jsonb then return null; end if;
    select coalesce(jsonb_object_agg(k, v_old -> k), '{}'::jsonb) into v_old
      from jsonb_object_keys(v_changed) k;
    v_new := v_changed;
  end if;
  perform private.write_audit(v_org, tg_table_name, coalesce(v_row ->> 'id', v_row ->> 'organization_id'),
                              tg_op, v_old, v_new, '{}'::jsonb);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'organizations', 'users', 'suppliers', 'supplier_facilities', 'products', 'product_specs',
    'organization_procedures', 'fsvp_plans', 'supplier_evaluations', 'supplier_change_events',
    'supplier_upload_tokens', 'compliance_documents', 'verification_activities', 'fda_events',
    'shipments', 'regulatory_alerts', 'capa_records', 'capa_tasks', 'capa_updates', 'coa_results',
    'lot_holds', 'discovery_shortlist'
  ] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function private.audit_row_change()', t);
  end loop;
end $$;

-- Recompute the chain for one tenant; returns the first broken entry, if any.
create or replace function public.verify_audit_chain(p_org uuid)
returns table (ok boolean, entries bigint, first_bad_id bigint)
language plpgsql stable security invoker set search_path = '' as $$
declare
  r record; v_prev text := null; v_n bigint := 0;
begin
  for r in select * from public.audit_trail where organization_id = p_org order by id loop
    v_n := v_n + 1;
    if r.prev_hash is distinct from v_prev
       or r.entry_hash <> private.audit_entry_hash(r.prev_hash, r.organization_id, r.actor_id, r.actor_label,
            r.entity_type, r.entity_id, r.action, r.before_json, r.after_json, r.metadata, r.created_at) then
      return query select false, v_n, r.id; return;
    end if;
    v_prev := r.entry_hash;
  end loop;
  return query select true, v_n, null::bigint;
end $$;

-- ---------------------------------------------------------------------------
-- QI signing: FSVP plans
-- ---------------------------------------------------------------------------
create or replace function public.sign_fsvp_plan(p_plan_id uuid, p_attestation text)
returns public.fsvp_plans
language plpgsql security definer set search_path = '' as $$
declare
  v_user public.users;
  v_plan public.fsvp_plans;
  v_ts timestamptz := clock_timestamp();
  v_hash text;
  v_hazards jsonb;
begin
  select * into v_user from public.users where id = auth.uid() and is_active;
  if v_user.id is null then
    raise exception using errcode = '28000', message = 'Not signed in';
  end if;
  if not private.can_sign() then
    raise exception using errcode = '42501',
      message = 'Only a designated Qualified Individual with credentials on file can sign FSVP plans';
  end if;
  if length(coalesce(trim(p_attestation), '')) < 20 then
    raise exception using errcode = '22023', message = 'An attestation statement of at least 20 characters is required';
  end if;

  select * into v_plan from public.fsvp_plans
   where id = p_plan_id and organization_id = v_user.organization_id for update;
  if v_plan.id is null then
    raise exception using errcode = 'P0002', message = 'Plan not found';
  end if;
  if v_plan.status <> 'draft' then
    raise exception using errcode = '55000', message = 'Plan is already signed';
  end if;

  v_hazards := coalesce(v_plan.hazard_analysis_json -> 'hazards', '[]'::jsonb);
  if jsonb_typeof(v_hazards) <> 'array' or jsonb_array_length(v_hazards) = 0 then
    raise exception using errcode = '23514', message = 'Hazard analysis must list at least one evaluated hazard';
  end if;
  if v_plan.verification_type is null or v_plan.verification_frequency is null then
    raise exception using errcode = '23514', message = 'Verification activity and frequency are required';
  end if;
  if coalesce(trim(v_plan.verification_justification), '') = '' then
    raise exception using errcode = '23514', message = 'A written justification for the verification activity is required (21 CFR 1.506(d))';
  end if;

  v_hash := encode(extensions.digest(convert_to(jsonb_build_object(
      'plan_id', v_plan.id, 'organization_id', v_plan.organization_id, 'supplier_id', v_plan.supplier_id,
      'product_id', v_plan.product_id, 'version', v_plan.version,
      'intended_use', v_plan.intended_use_json, 'hazard_analysis', v_plan.hazard_analysis_json,
      'verification_type', v_plan.verification_type, 'verification_frequency', v_plan.verification_frequency,
      'verification_justification', v_plan.verification_justification,
      'signed_by', v_user.id, 'signed_at', to_char(v_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
      'attestation', p_attestation)::text, 'UTF8'), 'sha256'), 'hex');

  -- Supersede the current signed plan for this supplier+product, if any.
  update public.fsvp_plans set status = 'superseded'
   where organization_id = v_plan.organization_id and supplier_id = v_plan.supplier_id
     and product_id = v_plan.product_id and status = 'signed';

  update public.fsvp_plans
     set status = 'signed', qi_signed_by = v_user.id, qi_signed_at = v_ts, signature_hash = v_hash,
         attestation = p_attestation, qi_credentials_snapshot = v_user.qi_credentials,
         next_review_date = coalesce(next_review_date, (v_ts + interval '1 year')::date)
   where id = v_plan.id
   returning * into v_plan;

  perform private.write_audit(v_plan.organization_id, 'fsvp_plans', v_plan.id::text, 'SIGN', null,
    jsonb_build_object('signature_hash', v_hash, 'signed_at', v_ts, 'version', v_plan.version),
    jsonb_build_object('qi_name', v_user.full_name, 'qi_email', v_user.email, 'qi_credentials', v_user.qi_credentials,
                       'attestation', p_attestation));
  return v_plan;
end $$;

-- ---------------------------------------------------------------------------
-- QI signing: supplier evaluations (21 CFR 1.505) — also applies the decision
-- ---------------------------------------------------------------------------
create or replace function public.sign_supplier_evaluation(p_evaluation_id uuid, p_attestation text)
returns public.supplier_evaluations
language plpgsql security definer set search_path = '' as $$
declare
  v_user public.users;
  v_eval public.supplier_evaluations;
  v_ts timestamptz := clock_timestamp();
  v_hash text;
begin
  select * into v_user from public.users where id = auth.uid() and is_active;
  if v_user.id is null then raise exception using errcode = '28000', message = 'Not signed in'; end if;
  if not private.can_sign() then
    raise exception using errcode = '42501',
      message = 'Only a designated Qualified Individual with credentials on file can sign evaluations';
  end if;
  if length(coalesce(trim(p_attestation), '')) < 20 then
    raise exception using errcode = '22023', message = 'An attestation statement of at least 20 characters is required';
  end if;
  select * into v_eval from public.supplier_evaluations
   where id = p_evaluation_id and organization_id = v_user.organization_id for update;
  if v_eval.id is null then raise exception using errcode = 'P0002', message = 'Evaluation not found'; end if;
  if v_eval.qi_signed_at is not null then raise exception using errcode = '55000', message = 'Evaluation already signed'; end if;
  if v_eval.voided_at is not null then raise exception using errcode = '55000', message = 'Evaluation is voided'; end if;
  if v_eval.conclusion is null then raise exception using errcode = '23514', message = 'Record a conclusion before signing'; end if;

  v_hash := encode(extensions.digest(convert_to(jsonb_build_object(
      'evaluation_id', v_eval.id, 'supplier_id', v_eval.supplier_id, 'product_id', v_eval.product_id,
      'factors', v_eval.factors_json, 'conclusion', v_eval.conclusion, 'signed_by', v_user.id,
      'signed_at', to_char(v_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), 'attestation', p_attestation)::text,
      'UTF8'), 'sha256'), 'hex');

  update public.supplier_evaluations
     set qi_signed_by = v_user.id, qi_signed_at = v_ts, signature_hash = v_hash,
         next_due_date = coalesce(next_due_date, (v_eval.evaluation_date + interval '3 years')::date)
   where id = v_eval.id returning * into v_eval;

  update public.suppliers s
     set last_evaluation_date = v_eval.evaluation_date,
         next_evaluation_due = v_eval.next_due_date,
         reevaluation_required = false, reevaluation_reason = null, reevaluation_since = null,
         approval_status = case v_eval.conclusion
                             when 'approve' then 'approved'::public.approval_status
                             when 'approve_conditional' then 'conditional'::public.approval_status
                             else 'hold'::public.approval_status end,
         approved_at = case when v_eval.conclusion <> 'do_not_approve' then v_ts else s.approved_at end,
         approved_by = case when v_eval.conclusion <> 'do_not_approve' then v_user.id else s.approved_by end
   where s.id = v_eval.supplier_id and s.organization_id = v_eval.organization_id;

  -- Reevaluation alerts are satisfied by a signed evaluation.
  update public.regulatory_alerts
     set status = 'resolved', resolved_by = v_user.id, resolved_at = v_ts,
         resolution_note = 'Resolved by signed supplier evaluation ' || v_eval.id
   where organization_id = v_eval.organization_id and supplier_id = v_eval.supplier_id
     and alert_type = 'reevaluation_required' and status <> 'resolved';

  perform private.write_audit(v_eval.organization_id, 'supplier_evaluations', v_eval.id::text, 'SIGN', null,
    jsonb_build_object('signature_hash', v_hash, 'signed_at', v_ts, 'conclusion', v_eval.conclusion),
    jsonb_build_object('qi_name', v_user.full_name, 'qi_email', v_user.email, 'attestation', p_attestation));
  return v_eval;
end $$;

-- ---------------------------------------------------------------------------
-- Magic-link token redemption (service role only; atomic use counting)
-- ---------------------------------------------------------------------------
create or replace function public.redeem_upload_token(p_token_hash text)
returns public.supplier_upload_tokens
language plpgsql security definer set search_path = '' as $$
declare v_tok public.supplier_upload_tokens;
begin
  update public.supplier_upload_tokens
     set use_count = use_count + 1, last_used_at = now()
   where token_hash = p_token_hash and revoked_at is null and expires_at > now() and use_count < max_uses
  returning * into v_tok;
  if v_tok.id is null then
    raise exception using errcode = 'P0002', message = 'Upload link is invalid, expired, revoked or used up';
  end if;
  return v_tok;
end $$;
revoke all on function public.redeem_upload_token(text) from public, anon, authenticated;
grant execute on function public.redeem_upload_token(text) to service_role;

-- Release every active hold for a supplier/product (Vettly 1 release_facility_hold).
create or replace function public.release_holds(p_supplier_id uuid, p_product_id uuid, p_note text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_n integer;
begin
  if coalesce(trim(p_note), '') = '' then
    raise exception using errcode = '22023', message = 'A release note is required';
  end if;
  update public.lot_holds
     set status = 'released', released_at = now(), release_note = p_note,
         released_by = (select email from public.users where id = auth.uid())
   where supplier_id = p_supplier_id and (p_product_id is null or product_id = p_product_id) and status = 'held';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- New auth users get a profile from ADMIN-controlled app metadata only
-- (raw_app_meta_data cannot be set by the user; raw_user_meta_data can).
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := nullif(new.raw_app_meta_data ->> 'organization_id', '')::uuid;
  v_role public.user_role := coalesce(nullif(new.raw_app_meta_data ->> 'role', ''), 'Viewer')::public.user_role;
begin
  if v_org is not null and exists (select 1 from public.organizations where id = v_org) then
    insert into public.users (id, organization_id, full_name, email, role)
    values (new.id, v_org, coalesce(nullif(new.raw_app_meta_data ->> 'full_name', ''), split_part(new.email, '@', 1)),
            lower(new.email), v_role)
    on conflict (id) do nothing;
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Views (security_invoker => caller's RLS applies)
-- ---------------------------------------------------------------------------
create view public.v_documents with (security_invoker = true) as
select d.*,
       s.name as supplier_name,
       p.name as product_name,
       (d.expiry_date - current_date) as days_to_expiry,
       case
         when d.voided_at is not null then 'voided'
         when d.status <> 'active' then d.status::text
         when d.expiry_date is null then 'valid'
         when d.expiry_date < current_date then 'expired'
         when d.expiry_date <= current_date + 7 then 'expiring_7'
         when d.expiry_date <= current_date + 30 then 'expiring_30'
         when d.expiry_date <= current_date + 60 then 'expiring_60'
         else 'valid'
       end as expiry_state
  from public.compliance_documents d
  join public.suppliers s on s.id = d.supplier_id
  left join public.products p on p.id = d.product_id;

-- Everything with a date that someone has to act on (Vettly 1 "due_items").
create view public.v_due_items with (security_invoker = true) as
select s.organization_id, 'evaluation_due'::text as kind, s.id as supplier_id, s.name as supplier_name,
       'Supplier evaluation' as item, s.next_evaluation_due as due_on, s.id::text as ref_id
  from public.suppliers s
 where s.next_evaluation_due is not null and s.archived_at is null and s.hidden_at is null
   and s.approval_status <> 'not_required'
union all
select s.organization_id, 'reevaluation_required', s.id, s.name,
       'Re-evaluation required: ' || coalesce(s.reevaluation_reason, 'see alerts'),
       coalesce(s.reevaluation_since::date, current_date), s.id::text
  from public.suppliers s
 where s.reevaluation_required and s.archived_at is null and s.hidden_at is null
union all
select v.organization_id, 'verification_due', v.supplier_id, s.name,
       initcap(replace(v.activity_type::text, '_', ' ')), v.due_date, v.id::text
  from public.verification_activities v join public.suppliers s on s.id = v.supplier_id
 where v.status = 'scheduled' and v.voided_at is null
union all
select d.organization_id, 'document_expiring', d.supplier_id, s.name,
       d.title, d.expiry_date, d.id::text
  from public.compliance_documents d join public.suppliers s on s.id = d.supplier_id
 where d.status = 'active' and d.voided_at is null and d.expiry_date is not null
   and d.expiry_date <= current_date + 60
union all
select c.organization_id, 'corrective_action_due', c.supplier_id, s.name, c.title, c.due_date, c.id::text
  from public.capa_records c join public.suppliers s on s.id = c.supplier_id
 where c.status <> 'closed' and c.voided_at is null and c.due_date is not null
union all
select p.organization_id, 'plan_review_due', p.supplier_id, s.name, 'FSVP plan review (v' || p.version || ')',
       p.next_review_date, p.id::text
  from public.fsvp_plans p join public.suppliers s on s.id = p.supplier_id
 where p.status = 'signed' and p.next_review_date is not null;

create view public.v_supplier_roster with (security_invoker = true) as
select s.*,
       coalesce((select array_agg(distinct p.hazard_category::text) from public.products p
                  where p.supplier_id = s.id and p.link_status <> 'archived'), '{}') as product_categories,
       (select count(*) from public.products p where p.supplier_id = s.id and p.link_status <> 'archived') as product_count,
       (select count(*) from public.regulatory_alerts a where a.supplier_id = s.id and a.status <> 'resolved') as open_alerts,
       (select count(*) from public.regulatory_alerts a where a.supplier_id = s.id and a.status <> 'resolved'
          and a.severity = 'critical') as critical_alerts,
       (select count(*) from public.lot_holds h where h.supplier_id = s.id and h.status = 'held') as active_holds,
       (select min(d.due_on) from public.v_due_items d where d.supplier_id = s.id
          and d.kind in ('verification_due', 'evaluation_due', 'plan_review_due')) as next_due_date
  from public.suppliers s;
