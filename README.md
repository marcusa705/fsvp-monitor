# Vettly 2 — FSVP compliance platform (prototype)

Multi-tenant B2B SaaS for U.S. food & beverage importers to run their **Foreign Supplier Verification
Program** (21 CFR Part 1, Subpart L): supplier risk scoring, FDA monitoring, document vault with AI
extraction + human confirmation, FSVP wizard with QI sign-off, CAPA, and a one-click FDA inspection export.

It merges the brief's ComplyHub-style feature set with everything worth keeping from **Vettly 1**
(VICS Foods' current app), and ships a tested migration for Vettly 1's real data.

> **Status: prototype.** It builds, typechecks and passes 271 automated tests against real PostgreSQL.
> It has not been clicked through in a browser against a live Supabase project yet: see "Before production".
> It does not touch the existing Vettly app, repo or database.

---

## Quick start (local)

Prerequisites: Node 20.9+, Docker, [Supabase CLI](https://supabase.com/docs/guides/local-development), optionally Deno 2 for function typechecks.

```bash
npm install
supabase start                      # local Postgres, Auth, Storage, Edge runtime
supabase db reset                   # applies supabase/migrations/* and supabase/seed.sql
cp .env.example .env.local          # paste the anon + service keys printed by `supabase start`
npm run dev                         # http://localhost:3000
```

Demo logins (password `VettlyDemo!2026`):

| Organization | Email | Role |
|---|---|---|
| Harbor & Vine Imports LLC | `qi@harborvine.test` | Qualified Individual (can sign) |
| | `admin@harborvine.test` | Admin (not a designated QI → cannot sign) |
| | `viewer@harborvine.test` | Viewer (read-only) |
| Northwind Provisions Inc. | `admin@northwind.test` | Admin, designated QI |
| | `qi@northwind.test` | Qualified Individual |

Sign in as one org, then the other, to see tenant isolation. Seed data: 6 Harbor & Vine suppliers
(Italian olive oil, Vietnamese shrimp, Mexican avocados, Peruvian quinoa, Indian spices, Turkish dried
fruit) spanning Low → Critical risk, 4 documents expiring within 30 days + 1 expired, 2 active FDA alerts
(Import Alert 16-129 DWPE, Warning Letter), a CAPA in progress, holds, shipments and 18 discovery listings.
All seeded firms, people and numbers are **fictional**.

---

## Testing

```bash
npm test                    # 82 unit tests (scoring, rules, extraction, adapters, monitor, binder…)
npm run test:integration    # 189 tests against real PostgreSQL: RLS, roles, signing, audit chain, seed, migration
npm run typecheck           # Node (tsc) + Deno (Edge Functions)
npm run lint
```

`test:integration` needs `TEST_DATABASE_URL` pointing at a **disposable** Postgres 15+ database (it is
dropped and rebuilt: `supabase/tests/supabase_stub.sql` → migrations → seed). With `supabase start`
running you can use `postgres://postgres:postgres@localhost:54322/vettly_test`.

What the integration suite proves:

* **Tenant isolation** — for every tenant table, users of one org see 0 rows of the other and cross-tenant
  UPDATE/DELETE affect 0 rows; cross-tenant INSERTs are refused; composite foreign keys stop a row in org A
  pointing at org B's data; storage objects are scoped to the org folder; anon sees nothing. A schema test
  fails if anyone adds a table without RLS or `organization_id`.
* **Roles enforced in the database** — Viewers can't write; only Admins change roles; nobody edits their own role;
  risk score / compliance status can't be edited by users.
* **QI sign-off** — only a QI (or Admin designated as QI) with credentials can sign; signing hashes the plan,
  supersedes the previous version, writes an audit entry; signed plans and evaluations are immutable.
* **Extraction → confirmation** — AI output can't become an active record without a confirming user; the
  confirmer is stamped by the database; AI output is write-once; confirmed records can't be edited or deleted.
* **Audit trail** — append-only (even for the service role) and hash-chained; tampering is detected.
* **CAPA** — can't close with open tasks or without a QI; the log is append-only.
* **Magic links** — only the service role can redeem; uses are counted atomically; expired/revoked links fail.
* **Seed** — matches the brief, and every seeded risk score equals the engine's output.
* **Vettly 1 migration** — column mapping, reported changes, warnings, alert mapping, legacy audit entries.

---

## Architecture

```
src/app/(app)/*            Next.js 16 App Router pages (server components, RLS-scoped user client)
src/app/api/*              Route handlers: route(permission, handler) → auth, server-side permission,
                           zod validation, typed { error: { code, message, fieldErrors } }
src/app/portal/[token]     Public supplier upload portal (magic link)
src/components/*           shadcn/ui-style components, Recharts, client forms
supabase/migrations/       Schema, security/audit/signing, RLS + storage, pg_cron schedules
supabase/functions/
  _shared/core/*           Pure domain logic shared by Next.js AND Deno (imports use .ts extensions)
  fsvp-monitor/            Daily FDA cross-reference + alert rules (cron or Admin)
  document-expiry-escalation/  60/30/7-day escalation (in-app; email hook)
  netsuite-sync/           Vendor sync + FSVP status push (ported from Vettly 1)
scripts/migrate-from-vettly1.ts   Real-data migration from Vettly 1
```

Security model, in layers: **RLS** on every table (`organization_id = current_org_id()`), **guard triggers**
for fields only the server may set (risk, signatures, confirmation, closure), **SECURITY DEFINER RPCs** as the only
path to sign, **composite FKs** for tenant-consistent references, and the **service role** used only after a route
has authorised the user, always with an explicit `organization_id` filter.

### Risk score (deterministic, `core/risk-scoring.ts`)

`score = 100 × Σ weight × risk` (higher = riskier). Tiers: <25 Low, <50 Medium, <75 High, ≥75 Critical.

| Component | Weight | Risk (0–1) comes from |
|---|---|---|
| FDA enforcement | 40% | 1 − Vettly 1's six-area FDA scorecard / 100 (inspections, 483s, warning letters, refusals, import alerts, recalls; bad −35, review −15, not checked −5) |
| Product inherent risk | 25% | Highest category risk of active products (infant formula 1.0 … oils 0.25), +0.10 if ready-to-eat, ≥0.80 if SAHCODHA |
| Third-party audit | 20% | Best valid audit/cert: GFSI-benchmarked graded 0.05–0.6; non-GFSI 0.55; only expired 0.8; none 1.0 |
| Document freshness | 15% | Per required record group: missing +0.20, expired +0.25, expiring ≤30 d +0.05 |

Floors: confirmed active Import Alert → ≥75; Warning Letter/OAI in 3 years → ≥50; FFR not active → ≥50.
Name-matched FDA records count toward the scorecard but never trigger floors until a person confirms them.
The supplier page's **Risk breakdown** modal shows every point's source.

### Live keys (where to plug them in)

| Service | Env var(s) | Adapter | Without keys |
|---|---|---|---|
| FDA Data Dashboard | `FDA_DD_USER`, `FDA_DD_KEY` | `LiveFdaDataSource` (`core/fda-source.ts`) | `MockFdaDataSource` + `core/fda-fixtures.ts` |
| openFDA recalls | `OPENFDA_API_KEY` (optional) | same | works keyless |
| OpenAI extraction | `OPENAI_API_KEY`, `OPENAI_MODEL` | `OpenAIDocumentExtractor` (`core/extraction.ts`) | `MockDocumentExtractor` (filename-based) |
| Email | — | `NotificationHook` in `document-expiry-escalation` | in-app notifications only |
| NetSuite | `NS_*`, `NETSUITE_ORG_ID` | `netsuite-sync` | returns `NOT_CONFIGURED` |

Set the same values as Edge Function secrets (`supabase secrets set …`) for the scheduled jobs.

### Scheduling

`20261208000004_cron.sql` schedules the functions with pg_cron + pg_net when those extensions exist. Store
`project_url` and `cron_secret` in Vault (instructions at the top of that file) and set the same `CRON_SECRET` as
a function secret. Functions also accept an Admin's JWT for on-demand runs.

---

## What came from Vettly 1

**Kept and merged:** the FDA monitor (Data Dashboard endpoints, field names, FEI + name matching with
"confirm match", facility & manufacturer FEIs, refusals under shipper names, openFDA recalls, FEI suggestions,
firm type-ahead), the six-area FDA scorecard, manual import-alert checks, supplier facilities, approval statuses
(pending/approved/conditional/watch/hold/not required), archive & hide, FSVP pathways (1.501–1.513), SAHCODHA
flags, controlled-by, manufacturer for traders, CBP FSVP code, supplier evaluations & 3-year reevaluations,
re-evaluation flags on new FDA findings, auditor independence/conflict checks, QI review of verification, COA
results vs. specs, lot/product/supplier holds, supplier change events, document language & English translation
(1.510(b)), versions, retention, voiding instead of deleting, upload-link limits (14 days / 5 uploads), the
"due soon" list, shipment arrival checks, and NetSuite vendor sync.

**Left out (unnecessary or deliberately removed):** the email system (being redesigned separately: notifications
and the email hook are in place), health checks, company setup checklist, document pairs, plan compare view,
multi-subsidiary companies (one company today), customer assurances (removed in Vettly 1 for now), and the Python
monthly report generator (the inspection binder and dashboard cover it).

### Migrating VICS Foods' data

1. Create a **new** Supabase project, `supabase link`, `supabase db push` (migrations only; never run `seed.sql` there).
2. In the Vettly 1 SQL editor run `scripts/vettly1-export.sql`; save the JSON as `vettly1-export.json` (git-ignored; real data).
3. `NEW_DATABASE_URL=postgres://… npm run migrate:vettly1 -- vettly1-export.json --dry-run`, review, then run without `--dry-run`.
4. Invite the staff listed in the output from Supabase Auth with app metadata `{organization_id, role}`.

Rehearsed on a read-only snapshot of the live Vettly 1 database (8 Dec 2026): 61 suppliers, 38 facilities,
367 FDA events, 255 alerts, 58 monitor runs and 1,323 audit entries migrated with no value changes; a second
run inserted nothing; the audit chain verified. Not migrated: email log/settings and health checks (by design).
Note: migrated suppliers score Medium/High mainly because Vettly 1 holds no products, audits or documents yet —
those count as missing FSVP records and the scores fall as records are added.

---

## Assumptions & interpretations (flagged)

* **Import Alerts** — FDA publishes no Import Alert API. Live mode returns `NOT_CONFIGURED`; staff record checks
  (as in Vettly 1). The mock shows how a feed plugs in.
* **Food Facility Registration** status isn't publicly queryable; it is recorded from evidence.
* **Data Dashboard** request/response shape is the one Vettly 1 uses in production (`POST /v1/<endpoint>`,
  `Authorization-User/Key`, rows under `result`).
* **1.506(d)(2)** SAHCODHA hazards controlled by the supplier default to an annual onsite audit; another activity
  requires a written determination (≥40 chars).
* **Severity × likelihood 1–5** and the "≥8 suggests control" threshold are an industry convention, not FDA-prescribed.
* **Category risk values** are a heuristic informed by FDA high-risk designations, not an FDA scale.
* **Readiness pillars**: procedures approved & in date; products with a signed hazard analysis (or documented
  exemption); approved suppliers with a signed evaluation within 3 years; signed plans with a passing verification
  inside their frequency window (per-shipment ⇒ 90 days); CAPAs closed or on schedule.
* **Admins as QIs** — the brief's roles are kept; an Admin can be *designated* QI (common at small importers, as in Vettly 1).
* **`discovery_listings`** is shared, operator-curated reference data, the one table without `organization_id`
  (read-only to tenants; shortlists are tenant-owned).
* Column naming: `organization_id` everywhere (brief's `users.org_id`); `file_url` holds a storage path, served via
  5-minute signed URLs.

## Before production

* Click-through QA in a browser against a real Supabase project (not done in this prototype).
* Generate Supabase TypeScript types (`supabase gen types`) to replace untyped query results.
* Admin user-invite UI (invites currently via Supabase Auth with app metadata).
* Connect the new email system to the `NotificationHook`.
* Real FDA and OpenAI keys; review OpenAI data-processing terms for supplier documents.
