"""Command-line entry point.

    python -m vettly_report INPUT [--start YYYY-MM-DD] [--end YYYY-MM-DD]
                            [--label TEXT] [--out DIR] [--no-pdf]

Exit codes: 0 success, 2 bad arguments or unreadable input, 3 render failure.
Data-quality problems never cause a non-zero exit; they are reported inside
the document (section 4) and summarised on stderr.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import date
from pathlib import Path

from .aggregate import build_report
from .assumptions import build_assumptions
from .config import ReportConfig
from .load import InputError, load
from .email import build_payload, sql_statement, write_payload
from .render import render_html, render_pdf

log = logging.getLogger("vettly_report")


def _date(s: str) -> date:
    try:
        return date.fromisoformat(s)
    except ValueError as e:
        raise argparse.ArgumentTypeError(f"expected YYYY-MM-DD, got {s!r}") from e


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(prog="vettly_report", description="Generate the monthly supplier report package.")
    ap.add_argument("input", help="export JSON file, or a directory of per-section JSON files")
    ap.add_argument("--start", type=_date, help="period start (inclusive); omit for start of records")
    ap.add_argument("--end", type=_date, help="period end (inclusive); omit for export date")
    ap.add_argument("--month", help="shorthand for a calendar month, e.g. 2026-11")
    ap.add_argument("--label", help="period label shown on the report")
    ap.add_argument("--out", default="out", help="output directory (default: ./out)")
    ap.add_argument("--name", default=None, help="output file stem (default derived from period)")
    ap.add_argument("--no-pdf", action="store_true", help="write HTML only")
    ap.add_argument("--email", choices=("none", "html", "pdf", "both"), default="none",
                    help="also write the email payload (<stem>.email.json and .email.sql) with the "
                         "chosen report file(s) attached; 'html' keeps the payload small")
    ap.add_argument("-v", "--verbose", action="store_true")
    return ap.parse_args(argv)


def month_bounds(month: str) -> tuple[date, date]:
    y, m = (int(x) for x in month.split("-"))
    start = date(y, m, 1)
    end = date(y + (m == 12), 1 if m == 12 else m + 1, 1)
    from datetime import timedelta
    return start, end - timedelta(days=1)


def main(argv: list[str] | None = None) -> int:
    a = parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO, format="%(levelname)s %(message)s")

    start, end, label = a.start, a.end, a.label
    if a.month:
        try:
            start, end = month_bounds(a.month)
        except (ValueError, TypeError):
            log.error("--month must look like YYYY-MM")
            return 2
        label = label or start.strftime("%B %Y")
    if start and end and start > end:
        log.error("--start is after --end")
        return 2
    cfg = ReportConfig(period_start=start, period_end=end, period_label=label)

    try:
        ds = load(a.input)
    except InputError as e:
        log.error("%s", e)
        return 2

    report = build_report(ds, cfg)
    report.assumptions = build_assumptions(report)
    html = render_html(report, report.assumptions)

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    stem = a.name or ("Supplier Report " + (a.month or (end.isoformat() if end else report.reference_date.isoformat())))
    html_path = out / f"{stem}.html"
    html_path.write_text(html, encoding="utf-8")
    log.info("wrote %s", html_path)

    summary = {
        "period": cfg.label(), "attention": len(report.attention),
        "critical_suppliers": sum(1 for i in report.attention if i.worst == "critical"),
        "health": report.health.status, "data_issues": len(report.issues),
        "missing_sections": sorted(set(("suppliers", "fda_events", "alerts", "health_checks",
                                         "monitor_runs", "facilities")) - report.present),
    }
    if not a.no_pdf:
        pdf_path = out / f"{stem}.pdf"
        try:
            pages = render_pdf(html_path, pdf_path)
        except Exception as e:  # browser missing, sandbox issues, ...
            log.error("PDF rendering failed (%s); HTML was written successfully", e)
            print(json.dumps(summary), file=sys.stderr)
            return 3
        summary["pdf_pages"] = pages
        log.info("wrote %s", pdf_path)
    if a.email != "none":
        attach = []
        if a.email in ("html", "both"):
            attach.append(html_path)
        if a.email in ("pdf", "both"):
            if a.no_pdf or not (out / f"{stem}.pdf").exists():
                log.error("--email %s needs the PDF; remove --no-pdf", a.email)
                return 2
            attach.append(out / f"{stem}.pdf")
        try:
            payload = build_payload(report, attach)
        except ValueError as e:
            log.error("email payload not written: %s", e)
            return 3
        jp = write_payload(payload, out / f"{stem}.email.json")
        (out / f"{stem}.email.sql").write_text(sql_statement(payload), encoding="utf-8")
        summary["email_payload"] = str(jp)
        log.info("wrote %s (+ .email.sql)", jp)
    if report.issues:
        log.warning("%d data-quality issue(s) flagged in the report (section 4)", len(report.issues))
    print(json.dumps(summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
