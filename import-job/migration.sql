-- FDA import entry history (Shipment-Details monthly files). Additive only:
-- no existing table, view, function, trigger or policy is changed.

-- Many FEIs per supplier, with the name/address FDA holds for each.
-- Only the import-history job reads this table; the daily FDA monitor does not.
create table if not exists public.supplier_feis (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  fei_number bigint not null,
  fda_name text,
  fda_address text,
  fda_city text,
  country text,
  is_current boolean not null default false,
  source text not null default 'manual',          -- manual | seed | candidate_confirmed
  notes text,
  created_at timestamptz not null default now(),
  created_by text,
  unique (supplier_id, fei_number)
);
create index if not exists supplier_feis_fei_idx on public.supplier_feis (fei_number);

-- Every FEI the import job should match: supplier_feis plus the FEIs the app
-- already holds (supplier record and facilities). Read-only union.
create or replace view public.import_feis with (security_invoker = true) as
  select supplier_id, fei_number, 'supplier_feis'::text as origin from public.supplier_feis
  union
  select id, fei_number, 'suppliers' from public.suppliers where fei_number is not null and archived_at is null
  union
  select supplier_id, fei_number, 'supplier_facilities' from public.supplier_facilities where fei_number is not null and archived_at is null;

-- One row per FDA entry line, keyed on Shipment ID ("Entry/DOC/Line").
create table if not exists public.import_entry_lines (
  shipment_id text primary key,                   -- e.g. 176-1054843-4/10003/1
  entry_number text not null,                     -- e.g. 176-1054843-4
  filer_code text generated always as (left(entry_number, 3)) stored,
  arrival_raw text,                               -- exactly as FDA gives it (some are 1900/2036)
  arrival_date date,
  submission_date date,
  port_district text,
  country_of_origin text,
  product_code text,
  product_description text,
  manufacturer_fei bigint,
  manufacturer_name text,
  manufacturer_line1 text,
  manufacturer_line2 text,
  manufacturer_city text,
  manufacturer_country text,
  filer_fei bigint,
  filer_name text,
  filer_line1 text,
  filer_line2 text,
  filer_city text,
  filer_state text,
  filer_county text,
  filer_zip text,
  filer_country text,
  final_disposition text,                         -- raw value, e.g. "OASIS MPro Issued"
  final_disposition_at timestamp,
  match_type text not null,                       -- fei | name
  name_match_supplier_id uuid references public.suppliers(id) on delete set null,
  source_file text not null,
  source_member text,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists iel_fei_idx on public.import_entry_lines (manufacturer_fei);
create index if not exists iel_entry_idx on public.import_entry_lines (entry_number);
create index if not exists iel_arrival_idx on public.import_entry_lines (arrival_date);

-- One row per monthly zip processed.
create table if not exists public.ingested_files (
  file_name text primary key,                     -- Shipment-Details-2025-06.zip
  size_bytes bigint,
  etag text,
  last_modified timestamptz,
  rows_scanned bigint,
  rows_kept integer,
  started_at timestamptz,
  finished_at timestamptz,
  seconds numeric,
  status text not null default 'running',         -- running | done | error
  error text,
  runner text
);

-- Which match keys (fei:<n> / name:<supplier>) each file has been scanned for,
-- so FEIs added later get the old files rescanned for them only.
create table if not exists public.import_scan_coverage (
  file_name text not null,
  etag text not null,
  match_key text not null,
  scanned_at timestamptz not null default now(),
  primary key (file_name, etag, match_key)
);

-- Candidate new FEIs: manufacturer name looks like a supplier, FEI not on file.
-- Never attached automatically; a person confirms or rejects.
create table if not exists public.import_fei_candidates (
  fei_number bigint not null,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  fda_name text,
  fda_address text,
  fda_city text,
  country text,
  line_count integer not null default 0,
  first_arrival date,
  last_arrival date,
  status text not null default 'pending',         -- pending | confirmed | rejected
  reviewed_by text,
  reviewed_at timestamptz,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (fei_number, supplier_id)
);

-- Recount candidate figures from the stored lines (called by the job after each file).
create or replace function public.refresh_import_fei_candidates() returns void
language sql security definer set search_path = public as $$
  insert into import_fei_candidates as c (fei_number, supplier_id, fda_name, fda_address, fda_city, country, line_count, first_arrival, last_arrival)
  select l.manufacturer_fei, l.name_match_supplier_id,
         (array_agg(l.manufacturer_name order by l.submission_date desc))[1],
         (array_agg(concat_ws(', ', nullif(l.manufacturer_line1,''), nullif(l.manufacturer_line2,'')) order by l.submission_date desc))[1],
         (array_agg(l.manufacturer_city order by l.submission_date desc))[1],
         (array_agg(l.manufacturer_country order by l.submission_date desc))[1],
         count(*), min(l.arrival_date) filter (where l.arrival_date between '2000-01-01' and current_date + 60),
         max(l.arrival_date) filter (where l.arrival_date between '2000-01-01' and current_date + 60)
  from import_entry_lines l
  where l.match_type = 'name' and l.name_match_supplier_id is not null and l.manufacturer_fei is not null
    and not exists (select 1 from import_feis f where f.fei_number = l.manufacturer_fei and f.supplier_id = l.name_match_supplier_id)
  group by 1, 2
  on conflict (fei_number, supplier_id) do update set
    fda_name = excluded.fda_name, fda_address = excluded.fda_address, fda_city = excluded.fda_city, country = excluded.country,
    line_count = excluded.line_count, first_arrival = excluded.first_arrival, last_arrival = excluded.last_arrival, updated_at = now();
$$;
revoke all on function public.refresh_import_fei_candidates() from public, anon, authenticated;

-- Read access for signed-in staff; writes only through the service role (the job).
alter table public.supplier_feis enable row level security;
alter table public.import_entry_lines enable row level security;
alter table public.ingested_files enable row level security;
alter table public.import_scan_coverage enable row level security;
alter table public.import_fei_candidates enable row level security;
drop policy if exists staff_read on public.supplier_feis;
create policy staff_read on public.supplier_feis for select to authenticated using ((select is_staff()));
drop policy if exists staff_read on public.import_entry_lines;
create policy staff_read on public.import_entry_lines for select to authenticated using ((select is_staff()));
drop policy if exists staff_read on public.ingested_files;
create policy staff_read on public.ingested_files for select to authenticated using ((select is_staff()));
drop policy if exists staff_read on public.import_fei_candidates;
create policy staff_read on public.import_fei_candidates for select to authenticated using ((select is_staff()));
