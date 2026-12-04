"""Severity rules and 'most serious first' ordering."""

from datetime import date

import pytest

from vettly_report import classify as C
from vettly_report.aggregate import build_report, event_sort_key
from vettly_report.config import ReportConfig
from vettly_report.load import FdaEvent, build_dataset


def ev(source, cls="", **kw):
    return FdaEvent(id="x", supplier_id="s", source=source, event_date=date(2025, 1, 1), classification=cls, **kw)


@pytest.mark.parametrize("source,cls,expected", [
    ("warning_letter", "", C.CRITICAL),
    ("compliance_action", "", C.CRITICAL),
    ("import_refusal", "Charges 241", C.CRITICAL),
    ("import_alert", "DWPE", C.CRITICAL),
    ("inspection", "Official Action Indicated (OAI)", C.CRITICAL),
    ("inspection", "Voluntary Action Indicated (VAI)", C.HIGH),
    ("inspection", "No Action Indicated (NAI)", C.INFO),
    ("citation", "21 CFR 120.6(b)", C.HIGH),
    ("recall", "Class I", C.CRITICAL),
    ("recall", "Class II", C.HIGH),
    ("recall", "Class III", C.INFO),
    ("other", "", C.INFO),
])
def test_event_severity(source, cls, expected):
    assert C.event_severity(ev(source, cls)) == expected


def test_rejected_match_is_never_an_offense():
    assert not C.is_offense_event(ev("warning_letter", match_rejected=True))
    assert C.is_offense_event(ev("warning_letter", needs_match_review=True))


def test_event_sort_key_orders_severity_then_confirmation_then_recency():
    rows = [
        ("high-new", C.HIGH, "confirmed", date(2026, 1, 1)),
        ("crit-unconf-new", C.CRITICAL, "unconfirmed", date(2026, 6, 1)),
        ("crit-conf-old", C.CRITICAL, "confirmed", date(2010, 1, 1)),
        ("crit-conf-new", C.CRITICAL, "confirmed", date(2025, 1, 1)),
        ("crit-conf-undated", C.CRITICAL, "confirmed", None),
    ]
    got = [r[0] for r in sorted(rows, key=lambda r: event_sort_key(r[1], r[2], r[3]))]
    assert got == ["crit-conf-new", "crit-conf-old", "crit-conf-undated", "crit-unconf-new", "high-new"]


def test_page1_order_most_serious_first(raw, now):
    r = build_report(build_dataset(raw), ReportConfig(), now)
    assert [i.supplier for i in r.attention] == ["Critical Co", "Unconfirmed Co", "High Co"]
    assert [i.worst for i in r.attention] == [C.CRITICAL, C.CRITICAL, C.HIGH]
    assert r.attention[1].match == "unconfirmed"


def test_recent_activity_breaks_ties(raw, now):
    # Two confirmed high-only suppliers: the one with a recent record leads.
    raw["fda_events"].append({"id": "e9", "supplier_id": "s-clean", "source": "citation",
                              "event_date": "2026-05-01"})
    r = build_report(build_dataset(raw), ReportConfig(), now)
    highs = [i.supplier for i in r.attention if i.worst == C.HIGH]
    assert highs == ["Clean Co", "High Co"]


def test_reportable_events_follow_page1_order(raw, now):
    r = build_report(build_dataset(raw), ReportConfig(), now)
    order = [e.supplier for e in r.reportable_events]
    assert order == ["Critical Co", "Critical Co", "Unconfirmed Co", "High Co"]
    assert r.reportable_events[0].source_label == "Import refusal"
