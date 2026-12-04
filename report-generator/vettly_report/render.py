"""Render a Report to HTML (Jinja2) and PDF (headless Chromium via Playwright)."""

from __future__ import annotations

from datetime import date, datetime
from pathlib import Path
from typing import Optional
from zoneinfo import ZoneInfo

from jinja2 import Environment, FileSystemLoader, StrictUndefined, select_autoescape

from . import __version__
from .aggregate import Report
from .assumptions import Assumption
from .classify import SEVERITY_LABEL

TEMPLATES = Path(__file__).parent / "templates"
ET = ZoneInfo("America/New_York")

_WHAT_KEY = {
    "supplier": "suppliers", "FDA event": "fda_events", "alert": "alerts",
    "API health": "health_checks", "API health-check": "health_checks",
    "FDA monitor-run": "monitor_runs", "FDA event and alert": "fda_events / alerts",
}


def fmt_dt(value: Optional[datetime]) -> str:
    if not value:
        return "—"
    return value.astimezone(ET).strftime("%b %d, %Y %H:%M ET")


def fmt_d(value: Optional[datetime | date]) -> str:
    if not value:
        return "—"
    if isinstance(value, datetime):
        value = value.astimezone(ET).date()
    return value.isoformat()


def pct(x: Optional[float]) -> str:
    return "—" if x is None else f"{x * 100:.1f}%"


def render_html(report: Report, assumptions: list[Assumption]) -> str:
    env = Environment(
        loader=FileSystemLoader(str(TEMPLATES)),
        autoescape=select_autoescape(["html", "j2"]),
        undefined=StrictUndefined,
        trim_blocks=False, lstrip_blocks=False,
    )
    env.globals.update(fmt_dt=fmt_dt, fmt_d=fmt_d, pct=pct, SEVERITY_LABEL=SEVERITY_LABEL,
                       what_key=lambda w: _WHAT_KEY.get(w, w), version=__version__)
    return env.get_template("report.html.j2").render(r=report, assumptions=assumptions)


def render_pdf(html_path: Path, pdf_path: Path) -> int:
    """Print the HTML to PDF. Returns the page count (0 if unknown)."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            page = browser.new_page()
            page.emulate_media(media="print", color_scheme="light")
            page.goto(html_path.resolve().as_uri(), wait_until="load")
            page.pdf(
                path=str(pdf_path), format="Letter", print_background=True,
                prefer_css_page_size=True, display_header_footer=True,
                header_template="<span></span>",
                footer_template=(
                    '<div style="font-size:8px;color:#667085;width:100%;padding:0 12mm;'
                    'display:flex;justify-content:space-between">'
                    "<span>FSVP Supplier Monitoring Report</span>"
                    '<span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>'
                    "</div>"),
            )
        finally:
            browser.close()
    try:
        from pypdf import PdfReader  # optional
        return len(PdfReader(str(pdf_path)).pages)
    except Exception:
        return 0
