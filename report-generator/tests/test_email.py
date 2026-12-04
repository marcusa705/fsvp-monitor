"""Monthly report email payload."""

import base64
import json

import pytest

from vettly_report import email as E
from vettly_report.aggregate import build_report
from vettly_report.assumptions import build_assumptions
from vettly_report.cli import main
from vettly_report.config import ReportConfig
from vettly_report.load import build_dataset


def build(raw, now):
    r = build_report(build_dataset(raw), ReportConfig(), now)
    r.assumptions = build_assumptions(r)
    return r


def test_subject_summarises_counts_and_health(raw, now):
    s = E.subject(build(raw, now))
    assert "2 critical, 1 high" in s and "API healthy" in s


def test_body_lists_offenses_in_order_and_caveats(raw, now):
    html = E.body_html(build(raw, now))
    assert html.index("Critical Co") < html.index("Unconfirmed Co") < html.index("High Co")
    assert "match unconfirmed" in html
    assert "Read with these caveats" in html
    assert "No offenses for the other 1 active supplier(s): Clean Co" in html
    assert "<style" not in html  # inline styles only, for email clients


def test_body_escapes_names(raw, now):
    raw["suppliers"][0]["name"] = "<b>Evil</b> & Co"
    html = E.body_html(build(raw, now))
    assert "<b>Evil</b>" not in html and "&lt;b&gt;Evil&lt;/b&gt; &amp; Co" in html


def test_missing_suppliers_is_placeholder_not_all_clear(now):
    r = build({"exported_at": "2026-12-04T00:00:00Z"}, now)
    html = E.body_html(r)
    assert "PLACEHOLDER" in html and "No offenses or open" not in html
    assert "supplier data missing" in E.subject(r)


def test_all_clear_email(raw, now):
    raw["fda_events"], raw["alerts"] = [], []
    for s in raw["suppliers"]:
        s["reevaluation_required"] = False
    r = build(raw, now)
    assert "no offenses" in E.subject(r)
    assert "No offenses or open critical/warning alerts" in E.body_html(r)


def test_payload_attachments_roundtrip(tmp_path, raw, now):
    f = tmp_path / "Supplier Report 2026-11.html"
    f.write_text("<html>report</html>")
    p = E.build_payload(build(raw, now), [f])
    assert p["attachments"][0]["filename"] == f.name
    assert base64.b64decode(p["attachments"][0]["content"]) == b"<html>report</html>"


def test_payload_size_limit(tmp_path, raw, now, monkeypatch):
    f = tmp_path / "big.pdf"
    f.write_bytes(b"x" * 100)
    monkeypatch.setattr(E, "MAX_ATTACH_BYTES", 10)
    with pytest.raises(ValueError):
        E.build_payload(build(raw, now), [f])


def test_sql_statement_quotes_safely(raw, now):
    p = E.build_payload(build(raw, now))
    p["html"] += "$vettly$ tricky"
    sql = E.sql_statement(p)
    assert sql.startswith("select private.send_monthly_report($vettlyx$")
    inner = sql[len("select private.send_monthly_report($vettlyx$"):-len("$vettlyx$::jsonb);")]
    assert json.loads(inner)["subject"] == p["subject"]


def test_cli_writes_email_files(tmp_path, raw):
    inp = tmp_path / "in.json"
    inp.write_text(json.dumps(raw))
    assert main([str(inp), "--out", str(tmp_path), "--no-pdf", "--name", "t", "--email", "html"]) == 0
    payload = json.loads((tmp_path / "t.email.json").read_text())
    assert payload["attachments"][0]["filename"] == "t.html"
    assert (tmp_path / "t.email.sql").read_text().startswith("select private.send_monthly_report(")
    assert main([str(inp), "--out", str(tmp_path), "--no-pdf", "--name", "t", "--email", "pdf"]) == 2
