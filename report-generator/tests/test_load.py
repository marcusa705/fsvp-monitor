"""Validation: malformed input is flagged, never fatal, never invented."""

import json

import pytest

from vettly_report.load import InputError, build_dataset, load, parse_datetime


def test_clean_input_has_no_issues(raw):
    ds = build_dataset(raw)
    assert len(ds.issues) == 0
    assert len(ds.suppliers) == 5 and len(ds.events) == 7
    assert ds.present == {"suppliers", "fda_events", "alerts", "health_checks", "monitor_runs", "facilities"}


def test_facility_count_ignores_archived(raw):
    ds = build_dataset(raw)
    assert {s.id: s.facility_count for s in ds.suppliers}["s-high"] == 2


def test_bad_date_is_flagged_and_left_empty(raw):
    raw["suppliers"][0]["last_checked_at"] = "yesterday"
    raw["fda_events"][0]["event_date"] = "2024-13-45"
    ds = build_dataset(raw)
    problems = {(i.section, i.record_id): i for i in ds.issues.issues}
    assert ("suppliers", "s-crit") in problems
    assert ("fda_events", "e1") in problems
    e1 = next(e for e in ds.events if e.id == "e1")
    assert e1.event_date is None  # not guessed
    assert ds.supplier("s-crit").last_checked_at is None


def test_event_for_unknown_supplier_is_excluded_and_flagged(raw):
    raw["fda_events"].append({"id": "orphan", "supplier_id": "nope", "source": "warning_letter",
                              "event_date": "2026-01-01"})
    ds = build_dataset(raw)
    assert all(e.id != "orphan" for e in ds.events)
    assert any(i.record_id == "orphan" and "not in supplier list" in i.problem for i in ds.issues.issues)


def test_duplicate_and_missing_ids(raw):
    raw["suppliers"].append(dict(raw["suppliers"][0]))  # duplicate id
    raw["suppliers"].append({"name": "No ID Inc"})
    raw["fda_events"].append("not a record")
    ds = build_dataset(raw)
    assert len(ds.suppliers) == 5
    probs = [i.problem for i in ds.issues.issues]
    assert "duplicate id" in probs and "missing id" in probs and "record is not an object" in probs


def test_unknown_values_fail_safe(raw):
    raw["fda_events"].append({"id": "x", "supplier_id": "s-clean", "source": "telepathy",
                              "event_date": "2026-01-01"})
    raw["alerts"].append({"id": "ax", "supplier_id": "s-clean", "severity": "apocalyptic",
                          "status": "weird", "title": "?"})
    ds = build_dataset(raw)
    ev = next(e for e in ds.events if e.id == "x")
    al = next(a for a in ds.alerts if a.id == "ax")
    assert ev.source == "other"
    assert al.severity == "warning" and al.status == "open"  # never hidden
    assert len(ds.issues) == 3


def test_section_wrong_type_is_treated_as_missing(raw):
    raw["alerts"] = {"oops": 1}
    ds = build_dataset(raw)
    assert "alerts" not in ds.present
    assert any(i.section == "alerts" for i in ds.issues.issues)


def test_missing_vs_empty_section(raw):
    del raw["health_checks"]
    raw["alerts"] = []
    ds = build_dataset(raw)
    assert "health_checks" not in ds.present
    assert "alerts" in ds.present and ds.alerts == []


def test_malformed_health_check_entries(raw):
    raw["health_checks"].append({"id": 3, "checked_at": "2026-12-04T19:00:00Z", "status": "ok",
                                 "checks": [{"no": "name"}, "junk"]})
    raw["health_checks"].append({"id": 4, "status": "ok"})  # no timestamp
    ds = build_dataset(raw)
    assert [h.id for h in ds.health_checks] == ["1", "2", "3"]
    assert sum(1 for i in ds.issues.issues if i.section == "health_checks") == 3


def test_parse_datetime_variants():
    assert parse_datetime("2026-12-04T11:17:47.678+00:00").microsecond == 678000
    assert parse_datetime("2026-12-04 11:17:47.123456789Z").microsecond == 123456
    assert parse_datetime("2026-12-04T11:17:47").tzinfo is not None
    with pytest.raises(ValueError):
        parse_datetime("not a date")


def test_unreadable_input_raises_input_error(tmp_path):
    bad = tmp_path / "bad.json"
    bad.write_text("{not json")
    with pytest.raises(InputError):
        load(bad)
    with pytest.raises(InputError):
        load(tmp_path / "missing.json")
    lst = tmp_path / "list.json"
    lst.write_text("[]")
    with pytest.raises(InputError):
        load(lst)


def test_directory_input(tmp_path, raw):
    for k in ("suppliers", "fda_events"):
        (tmp_path / f"{k}.json").write_text(json.dumps(raw[k]))
    (tmp_path / "meta.json").write_text(json.dumps({"exported_at": raw["exported_at"]}))
    ds = load(tmp_path)
    assert ds.present == {"suppliers", "fda_events"}
    assert ds.exported_at is not None
