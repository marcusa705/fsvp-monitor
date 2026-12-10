# fda-monitor (live: Supabase version 22)

This is the deployed source of the `fda-monitor` server function. **Start every change from this file**, then deploy
it and commit it here. On Dec 10 a deploy built from an older copy silently removed the accuracy fixes (wrong-company
recalls, duplicate refusals, "confirm match" on FEIs already on file); keeping the source here prevents that.

An hourly database job (`private.run_accuracy_check()`, cron `fsvp-hourly-accuracy-check`, results in
`public.accuracy_checks` and on Admin › System) applies the same matching rules to the stored data, so a bad deploy
can't leave wrong FDA records showing for more than an hour.
