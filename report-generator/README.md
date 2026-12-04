# Vettly monthly supplier report

Generates the FSVP supplier monitoring report package (HTML + PDF) from a Vettly data export.

```
data export (JSON)  →  load + validate  →  aggregate + classify  →  assumptions  →  HTML  →  PDF
```

## Quick start

```bash
pip install -r requirements.txt
playwright install chromium            # once, for PDF output

# 1. Export: run sql/export.sql in Supabase, save the JSON result to data/
# 2. Generate
python -m vettly_report data/vettly_export_2026-12-04.json --month 2026-11 --out out
python -m vettly_report data/vettly_export_2026-12-04.json --out out            # all records to date
python -m vettly_report data/export.json --start 2026-11-01 --end 2026-11-30 --label "November 2026"
python -m vettly_report data/export.json --no-pdf                                # HTML only
python -m vettly_report data/export.json --month 2026-11 --email html             # + email payload

# 3. Test
python -m pytest -q
```

The CLI prints a one-line JSON summary (period, suppliers needing attention, health status, data issues, missing sections, PDF pages).

| Exit code | Meaning |
|---|---|
| 0 | Report written. Data-quality problems are reported *inside* the document, not as failures. |
| 2 | Bad arguments, or the input file is missing / not valid JSON / not an object. |
| 3 | HTML written but PDF rendering failed (e.g. Chromium not installed). |

## Input format

One JSON object keyed by section (what `sql/export.sql` produces). A directory holding `suppliers.json`, `fda_events.json`, … and an optional `meta.json` with `exported_at` also works.

| Key | Required fields | Optional fields used |
|---|---|---|
| `exported_at` | – | ISO timestamp; "data as of" on the report |
| `suppliers` | `id`, `name` | `country`, `fei_number`, `fsvp_status`, `last_checked_at`, `last_evaluation_date`, `next_evaluation_due`, `reevaluation_required`, `reevaluation_reason`, `archived_at`, `hidden_at` |
| `fda_events` | `id`, `supplier_id`, `source` | `event_date`, `classification`, `summary`, `external_id`, `url`, `needs_match_review`, `match_rejected`, `first_seen_at` |
| `alerts` | `id`, `severity`, `status` | `supplier_id`, `kind`, `title`, `created_at`, `due_on` |
| `health_checks` | `id`, `checked_at` | `status`, `checks` (list of `{check, detail, status}`) |
| `monitor_runs` | `id` | `started_at`, `finished_at`, `status`, `suppliers_checked`, `new_events`, `errors` |
| `facilities` | `id`, `supplier_id` | `archived_at` (used for the facility count) |

**Missing vs empty.** A missing or `null` section is *not supplied*: the report shows a dashed **PLACEHOLDER** box and lists a `MISSING_<SECTION>` assumption. An empty list `[]` means *none recorded* and is reported as zero.

## How inputs map to the report

| Report section | Built from | Logic |
|---|---|---|
| **1. Page 1: offenses** | `suppliers` (active only), `fda_events`, `alerts` | One row per active supplier with an offense. Ordered by worst severity, then confirmed before name-match-only evidence, then suppliers with records in the last 3 years, then latest record date. Lists the active suppliers with no offenses, and a one-line count for archived suppliers. |
| **1. Page 1: API health** | `health_checks`, `monitor_runs` | Status is Healthy / Degraded / Down / No data / Not provided. Known false positives are excluded (see below). Expected HTTP replies (e.g. 404 from supplier-upload for its dummy-token ping) are defined by the health check itself. |
| **1. Page 1: caveats** | assumptions marked important | Partial coverage, unconfirmed matches, feed gaps, missing sections, data issues. |
| **2. Summary** | everything | Full assumptions list, supplier counts, FDA events by severity / match status / type (active vs archived), alerts, set-up gaps, and the reportable-event list for active suppliers. |
| **3. Supplier status list** | `suppliers`, `facilities`, events, alerts | Every supplier, active first, then by urgency. Status: *Action required* (confirmed critical event, reevaluation flag or open critical alert), *Review*, *Not monitored*, *No issues found*, *FSVP not required*. |
| **4. Data quality & method** | load issues, health detail | Every validation problem with the action taken, failing checks, monitor-run notes, severity rules. |

### Severity and "offense"

| Severity | FDA records | Alerts / flags |
|---|---|---|
| Critical | warning letter, compliance action, import refusal, import alert (DWPE), OAI inspection, Class I recall | open critical alert |
| High | Form 483 citation, VAI inspection, Class II recall | open warning alert, FSVP reevaluation flag |
| Info | NAI inspection, Class III recall, other | listed in counts only |

An **offense** is any Critical or High item. Records a reviewer rejected as a different company are never offenses. Name-matched records that haven't been reviewed are included but marked *unconfirmed*. These rules match the colours used in the Vettly app (`vettly_report/classify.py`).

### Reporting period

`--month`, `--start`/`--end`, or neither (all records to date). FDA events are placed in the period by `event_date`. Events with no date are kept and counted as undated, never dropped. Alerts, health checks and monitor runs use their timestamps. "Recent" means within 3 years of the period end, or of the export date if no end is given (`ReportConfig.recent_years`).

### Known false positives

`ReportConfig.false_positive_checks` lists `(check name, detail substring)` pairs that are excluded from health status. By default this covers the health-check job reporting its own run as `running`, which is always a "fail" while it executes. Every exclusion is counted and stated in the report.

## Emailing the report

`--email html|pdf|both` also writes `<stem>.email.json` and `<stem>.email.sql`. The email body is a summary of page 1 (caveats, offenses, API health) with inline styles, and the chosen report file(s) are attached (`html` keeps the payload around 60 KB; the PDF adds about 300 KB).

To send it, run the `.email.sql` statement against the Vettly database (Supabase SQL editor or the Supabase connector):

```sql
select private.send_monthly_report($vettly${...payload...}$vettly$::jsonb);
```

`private.send_monthly_report` posts the payload to the app's `fsvp-notify` function with the stored cron secret, so whoever sends never handles the secret. `fsvp-notify` emails it through Resend to the **digest recipients** (Vettly → Settings → Email: the digest recipient list plus everyone with a digest role, admins by default) and records the result in `public.email_log` with kind `monthly_report`.

**One-time setup:** add the Supabase Edge Function secrets `RESEND_API_KEY` (from a Resend account) and `EMAIL_FROM` (an address on a domain verified in Resend). Until then every email is logged as `not_configured` and nothing is sent.

Limits enforced by `fsvp-notify`: body under 200 KB; at most 3 attachments, `.pdf` or `.html` only, 8 MB total.

## Error handling

* Bad records never stop a run. Each problem is logged as an issue (section, record, problem, action taken) and shown in section 4.
* Nothing is invented. An invalid date becomes "not recorded". An event or alert with an unknown supplier is excluded or shown as unattributed. An unknown alert severity or status is treated as `warning` / `open` so it can't be hidden.
* Consistency check: an active supplier still flagged for reevaluation when every FDA record matched to it was rejected is reported as a likely stale flag.
* All input text is HTML-escaped.

## Code layout

```
vettly_report/
  config.py       ReportConfig (period, rule settings), Issue log
  load.py         read JSON / directory, validate into typed records
  classify.py     severity and offense rules
  aggregate.py    page-1 ranking, summary counts, supplier status, health summary
  assumptions.py  working assumptions with stable codes
  render.py       Jinja2 → HTML, Playwright/Chromium → PDF
  email.py        monthly email payload (summary body + attachments) and its SQL
  templates/report.html.j2
  cli.py          command line
tests/            65 tests: validation, severity + ordering, aggregation, health,
                  assumptions, placeholders, rendering, email payload, CLI,
                  page-1-fits-one-page PDF check
sql/export.sql    Supabase export query
```

To change a rule, edit `classify.py` or `ReportConfig`, add a test, and the report's method section and assumptions stay in sync.
