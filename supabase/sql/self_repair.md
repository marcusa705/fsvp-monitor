# Self-repair (Dec 12, applied as migration `self_repair`)

The 2-hour cron job `fsvp-health-check` now runs `select private.self_repair(); select private.run_health_check();`

`private.self_repair()` fixes, without anyone asking:
1. Core scheduled jobs (daily FDA check, weekly reminders, health check) switched off -> switched back on.
2. An FDA check started over 2 hours ago that never finished -> closed as failed.
3. No complete, error-free daily FDA check for over 26 hours (missed, failed or had errors) -> runs it again.
   Never while another check is running; at most 3 automatic re-runs a day.

Every fix is logged in `public.self_repairs` and listed by the health check ("Automatic fixes in the last day").
The health check only goes red ("Daily FDA check fixed itself" = fail) if 3 re-runs in a day didn't work.

The FDA shipment-history loader (GitHub Actions) repairs itself separately: a bad month is skipped and retried on the
next run, a run that runs out of time queues the next one, and the daily run picks up anything missing.
