"""Aggregation, health summary, period handling and stale-flag detection."""

from datetime import date

from vettly_report.aggregate import build_report
from vettly_report.config import ReportConfig
from vettly_report.load import build_dataset


def report(raw, now, **cfg):
    return build_report(build_dataset(raw), ReportConfig(**cfg), now)


def test_summary_counts(raw, now):
    s = report(raw, now).summary
    assert (s["suppliers_total"], s["suppliers_active"], s["suppliers_archived"]) == (5, 4, 1)
    a = s["events_active"]
    assert a["total"] == 6 and a["rejected"] == 1 and a["confirmed"] == 4 and a["unconfirmed"] == 1
    assert a["by_severity"] == {"critical": 2, "high": 2, "info": 1}
    assert s["events_archived"]["by_severity"]["critical"] == 1
    assert s["alerts_open"] == {"critical": 1, "warning": 0, "info": 0}
    assert s["alerts_resolved"] == 1
    assert s["reevaluation_active"] == 1
    assert s["new_events_discovered"] == 7


def test_archived_suppliers_not_on_page1(raw, now):
    r = report(raw, now)
    assert "Archived Co" not in [i.supplier for i in r.attention]
    assert r.archived_attention["suppliers"] == 1 and r.archived_attention["critical_events"] == 1
    assert r.clear_active == ["Clean Co"]


def test_attention_item_details(raw, now):
    top = report(raw, now).attention[0]
    assert top.counts == {"Import refusal": 1, "Form 483 citation": 1}
    assert top.recent == 2 and top.latest == date(2024, 12, 2)
    assert top.open_alerts == {"critical": 1, "warning": 0}
    assert "Complete FSVP reevaluation" in top.action


def test_period_filter_and_history(raw, now):
    r = report(raw, now, period_start=date(2026, 1, 1), period_end=date(2026, 11, 30))
    # Critical Co stays on page 1 via its open critical alert and reevaluation flag (not old events),
    # and leads: a certain open alert outranks a name-match-only warning letter.
    assert [i.supplier for i in r.attention] == ["Critical Co", "Unconfirmed Co"]
    crit = next(i for i in r.attention if i.supplier == "Critical Co")
    assert crit.counts == {}
    assert r.summary["events_before_period"] == 6


def test_undated_events_are_kept(raw, now):
    raw["fda_events"].append({"id": "nd", "supplier_id": "s-clean", "source": "warning_letter"})
    r = report(raw, now, period_start=date(2026, 1, 1), period_end=date(2026, 11, 30))
    assert "Clean Co" in [i.supplier for i in r.attention]
    assert r.summary["events_active"]["undated"] == 1
    assert any("missing event_date" in i["problem"] for i in r.issues)


def test_stale_reevaluation_flag_detected(raw, now):
    raw["suppliers"][3]["reevaluation_required"] = True  # Clean Co: only a rejected refusal on file
    raw["suppliers"][3]["reevaluation_reason"] = "FDA import refusal (matched by name - confirm)"
    r = report(raw, now)
    item = next(i for i in r.attention if i.supplier == "Clean Co")
    assert "looks stale" in item.action
    assert any(i["section"] == "consistency" and i["record_id"] == "Clean Co" for i in r.issues)


def test_health_false_positive_excluded(raw, now):
    h = report(raw, now).health
    assert h.status == "Healthy"
    assert h.false_positives == 2 and h.snapshots_raw_fail == 2 and h.snapshots_fail_after_exclusions == 0
    assert h.pass_rate == 1.0
    assert h.observations == []  # expected codes (e.g. 404 for a dummy-token ping) are not flagged
    assert h.runs_total == 2 and h.runs_ok == 2 and h.runs_with_notes == 1


def test_health_real_failure_degrades(raw, now):
    raw["health_checks"][1]["checks"].append(
        {"check": "No stuck FDA runs", "detail": "2 unfinished run(s)", "status": "fail"})
    h = report(raw, now).health
    assert h.status in ("Degraded", "Down")
    assert h.real_failures[0].check == "No stuck FDA runs"


def test_failed_monitor_run_degrades(raw, now):
    raw["monitor_runs"][1]["status"] = "error"
    h = report(raw, now).health
    assert h.status == "Degraded" and h.runs_failed == 1


def test_health_not_provided(raw, now):
    del raw["health_checks"], raw["monitor_runs"]
    h = report(raw, now).health
    assert h.status == "Not provided" and not h.provided_health


def test_supplier_status_list_covers_everyone(raw, now):
    rows = report(raw, now).supplier_status
    assert len(rows) == 5
    assert [r.scope for r in rows] == ["Active"] * 4 + ["Archived"]
    by = {r.name: r for r in rows}
    assert by["Critical Co"].overall == "Action required"
    assert by["Unconfirmed Co"].overall == "Review"
    assert by["Clean Co"].overall == "No issues found"
    assert by["High Co"].facilities == 2
    assert rows[0].name == "Critical Co"
