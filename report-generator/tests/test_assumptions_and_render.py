"""Assumption flagging, placeholder handling, and end-to-end rendering."""

import json
import shutil
from datetime import date

import pytest

from vettly_report.aggregate import build_report
from vettly_report.assumptions import build_assumptions
from vettly_report.cli import main, month_bounds
from vettly_report.config import ReportConfig
from vettly_report.load import build_dataset
from vettly_report.render import render_html


def build(raw, now, **cfg):
    r = build_report(build_dataset(raw), ReportConfig(**cfg), now)
    r.assumptions = build_assumptions(r)
    return r


def codes(r):
    return {a.code for a in r.assumptions}


# ---------------------------------------------------------- assumptions --

def test_baseline_assumptions(raw, now):
    c = codes(build(raw, now))
    assert {"PERIOD_ALL", "MONITORING_START", "OFFENSE_DEFINITION", "UNCONFIRMED_MATCHES",
            "SCOPE_ACTIVE", "HEALTH_FALSE_POSITIVE", "FEED_COVERAGE_GAP"} <= c
    assert not any(x.startswith("MISSING_") for x in c)
    assert "DATA_ISSUES" not in c and "NO_EVALUATIONS" not in c


def test_period_assumptions(raw, now):
    assert "PERIOD" in codes(build(raw, now, period_start=date(2026, 11, 1), period_end=date(2026, 11, 30)))
    c = codes(build(raw, now, period_start=date(2026, 1, 1)))
    assert "PERIOD_OPEN" in c and "PARTIAL_COVERAGE" in c  # monitoring began 2026-11-24


def test_missing_sections_flagged(raw, now):
    del raw["alerts"], raw["health_checks"]
    r = build(raw, now)
    assert {"MISSING_ALERTS", "MISSING_HEALTH_CHECKS"} <= codes(r)
    assert all(a.important for a in r.assumptions if a.code.startswith("MISSING_"))


def test_data_issue_and_export_time_flags(raw, now):
    raw["suppliers"][0]["last_checked_at"] = "garbage"
    del raw["exported_at"]
    c = codes(build(raw, now))
    assert {"DATA_ISSUES", "EXPORT_TIME_UNKNOWN"} <= c


def test_no_evaluations_flag(raw, now):
    raw["suppliers"][3]["last_evaluation_date"] = None
    assert "NO_EVALUATIONS" in codes(build(raw, now))


def test_unconfirmed_flag_absent_when_all_confirmed(raw, now):
    raw["fda_events"][2]["needs_match_review"] = False
    assert "UNCONFIRMED_MATCHES" not in codes(build(raw, now))


# --------------------------------------------------------- placeholders --

def test_placeholders_for_missing_sections(raw, now):
    del raw["alerts"], raw["health_checks"], raw["monitor_runs"]
    html = render_html(r := build(raw, now), r.assumptions)
    assert html.count("PLACEHOLDER") >= 2
    assert "No alert data was supplied" in html
    assert "No API health data was supplied" in html


def test_empty_section_is_not_a_placeholder(raw, now):
    raw["alerts"] = []
    html = render_html(r := build(raw, now), r.assumptions)
    assert "No alert data was supplied" not in html
    assert "Open critical" in html


def test_no_supplier_data_gives_placeholders_not_zeros(now):
    r = build({"exported_at": "2026-12-04T00:00:00Z"}, now)
    html = render_html(r, r.assumptions)
    assert "No supplier data was supplied" in html
    assert "MISSING_SUPPLIERS" in codes(r)
    assert "No offenses or open critical/warning alerts" not in html  # must not claim "all clear"


def test_all_clear_message_when_no_offenses(raw, now):
    raw["fda_events"], raw["alerts"] = [], []
    for s in raw["suppliers"]:
        s["reevaluation_required"] = False
    html = render_html(r := build(raw, now), r.assumptions)
    assert "No offenses or open critical/warning alerts for active suppliers" in html


def test_html_escapes_input(raw, now):
    raw["suppliers"][0]["name"] = "<script>alert(1)</script>"
    html = render_html(r := build(raw, now), r.assumptions)
    assert "<script>alert(1)</script>" not in html


def test_page1_comes_first_and_sections_in_order(raw, now):
    html = render_html(r := build(raw, now), r.assumptions)
    i1, i2, i3, i4 = (html.index(x) for x in ('id="page1"', 'id="summary"', 'id="suppliers"', 'id="appendix"'))
    assert i1 < i2 < i3 < i4
    page1 = html[i1:i2]
    assert "Critical Co" in page1 and "API &amp; FDA data feed health" in page1
    assert page1.index("Critical Co") < page1.index("Unconfirmed Co") < page1.index("High Co")


# ------------------------------------------------------------------ CLI --

def test_month_bounds():
    assert month_bounds("2026-11") == (date(2026, 11, 1), date(2026, 11, 30))
    assert month_bounds("2026-12") == (date(2026, 12, 1), date(2026, 12, 31))


def test_cli_html_only(tmp_path, raw, capsys):
    inp = tmp_path / "in.json"
    inp.write_text(json.dumps(raw))
    assert main([str(inp), "--out", str(tmp_path), "--no-pdf", "--name", "t"]) == 0
    assert (tmp_path / "t.html").exists()
    out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert out["critical_suppliers"] == 2 and out["health"] == "Healthy"


def test_cli_bad_input_exit_code(tmp_path):
    assert main([str(tmp_path / "missing.json"), "--no-pdf"]) == 2
    assert main([str(tmp_path / "x.json"), "--month", "nope", "--no-pdf"]) == 2


@pytest.mark.skipif(shutil.which("pdfinfo") is None, reason="needs poppler")
def test_pdf_page1_stands_alone(tmp_path, raw):
    pytest.importorskip("playwright")
    pypdf = pytest.importorskip("pypdf")
    inp = tmp_path / "in.json"
    inp.write_text(json.dumps(raw))
    assert main([str(inp), "--out", str(tmp_path), "--name", "t"]) == 0
    pages = pypdf.PdfReader(str(tmp_path / "t.pdf")).pages
    assert "API & FDA data feed health" in pages[0].extract_text()
    assert pages[1].extract_text().lstrip().startswith("2. Summary report")
