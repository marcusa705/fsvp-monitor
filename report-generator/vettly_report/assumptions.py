"""Working assumptions printed at the top of the report.

Each assumption has a stable code so tests (and readers comparing months)
can rely on it. Assumptions are derived from the config and the data; an
assumption is only listed when it actually affects this report.
"""

from __future__ import annotations

from dataclasses import dataclass

from .aggregate import Report
from .load import SECTIONS

SECTION_TITLES = {
    "suppliers": "Supplier list",
    "fda_events": "FDA events",
    "alerts": "Alerts",
    "health_checks": "API health checks",
    "monitor_runs": "FDA monitor runs",
    "facilities": "Facilities",
}


@dataclass(frozen=True)
class Assumption:
    code: str
    text: str
    important: bool = False  # shown with emphasis on page 1


def build_assumptions(r: Report) -> list[Assumption]:
    out: list[Assumption] = []
    cfg = r.config

    if cfg.period_start is None and cfg.period_end is None:
        out.append(Assumption("PERIOD_ALL", "Reporting period covers all records to date (no start or "
                                            "end date given), so every FDA event on file is in scope."))
    elif cfg.period_start is None or cfg.period_end is None:
        out.append(Assumption("PERIOD_OPEN", f"Reporting period is open-ended: {cfg.label()}."))
    else:
        out.append(Assumption("PERIOD", f"Reporting period: {cfg.label()} (inclusive, by FDA event date)."))

    mon = r.data_span.get("monitoring_first")
    if mon:
        text = (f"Automated monitoring started {mon.date().isoformat()}. FDA records dated earlier were "
                "back-filled from FDA history when each supplier was first checked, not observed live.")
        out.append(Assumption("MONITORING_START", text))
        if cfg.period_start and cfg.period_start < mon.date():
            out.append(Assumption("PARTIAL_COVERAGE", "The period starts before monitoring began, so "
                                  "coverage for the early part of the period is partial.", True))

    out.append(Assumption("OFFENSE_DEFINITION",
                          "Offense = FDA warning letter, compliance action, import refusal, import alert, "
                          "OAI inspection or Class I recall (Critical); Form 483 citation, VAI inspection or "
                          "Class II recall (High); or an open critical/warning alert. Records a reviewer "
                          "rejected as a different company are excluded."))

    unconfirmed = sum(1 for e in r.reportable_events if e.match_status == "unconfirmed")
    if unconfirmed:
        out.append(Assumption("UNCONFIRMED_MATCHES",
                              f"{unconfirmed} reportable FDA record(s) for active suppliers were matched by "
                              "company name only and have not been confirmed. They are listed, marked "
                              "'unconfirmed', and ranked after confirmed records of the same severity.", True))

    arch = r.summary.get("suppliers_archived", 0)
    if arch:
        out.append(Assumption("SCOPE_ACTIVE",
                              f"Page 1 covers the {r.summary['suppliers_active']} active supplier(s). "
                              f"{arch} archived supplier(s) are listed in the status list and counted in the "
                              "summary but are not treated as needing action."))

    if r.health.false_positives:
        out.append(Assumption("HEALTH_FALSE_POSITIVE",
                              f"{r.health.false_positives} health-check failure(s) were the health-check job "
                              "reporting its own in-progress run. These are excluded from API health status."))
    for n in r.health.run_notes:
        if "credential" in n["note"].lower():
            first = n["first"].date().isoformat() if n["first"] else "?"
            last = n["last"].date().isoformat() if n["last"] else "?"
            out.append(Assumption("FEED_COVERAGE_GAP",
                                  f"{n['count']} FDA monitor run(s) between {first} and {last} reported: "
                                  f"\"{n['note']}\". Coverage in those runs was limited as the note describes.",
                                  True))
            break

    for name in SECTIONS:
        if name not in r.present:
            out.append(Assumption(f"MISSING_{name.upper()}",
                                  f"No {SECTION_TITLES[name].lower()} data was supplied; the related report "
                                  "content is shown as a placeholder, not as 'none found'.", True))

    active_rows = [s for s in r.supplier_status if s.scope == "Active"]
    if active_rows and all(s.last_evaluation is None for s in active_rows):
        out.append(Assumption("NO_EVALUATIONS",
                              "No FSVP evaluation dates are recorded for any active supplier; the status list "
                              "shows 'Not recorded' rather than a date."))

    if r.exported_at is None:
        out.append(Assumption("EXPORT_TIME_UNKNOWN", "The data export time was not recorded; figures are as "
                                                     "of when the input file was produced.", True))
    if r.issues:
        out.append(Assumption("DATA_ISSUES", f"{len(r.issues)} data-quality issue(s) were found in the input. "
                                             "Each is listed in section 4 with the action taken; no values were "
                                             "invented to fill gaps.", True))
    return out
