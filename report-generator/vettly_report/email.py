"""Build the monthly report email: a page-1 summary in the body, the report attached.

The email is sent by the app's `fsvp-notify` function (Resend), normally queued from SQL with
`select private.send_monthly_report('<payload json>'::jsonb)` so the sender never handles secrets.
This module only builds the payload; it does not send anything itself.

Email clients ignore <style> blocks and CSS variables, so everything here is inline-styled.
"""

from __future__ import annotations

import base64
import json
from html import escape
from pathlib import Path
from typing import Optional

from .aggregate import Report
from .classify import SEVERITY_LABEL
from .render import fmt_dt

MAX_HTML = 200_000  # mirrors the limit in fsvp-notify
MAX_ATTACH_BYTES = 8 * 1024 * 1024

_SEV_STYLE = {
    "critical": "background:#fdecea;color:#b42318",
    "high": "background:#fef4e5;color:#a15c07",
    "info": "background:#eef0f3;color:#475467",
}
_HEALTH_STYLE = {
    "Healthy": "background:#e7f6ee;color:#067647",
    "Down": "background:#fdecea;color:#b42318",
}


def _pill(text: str, style: str) -> str:
    return (f'<span style="display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;'
            f'font-weight:700;{style}">{escape(text)}</span>')


def subject(r: Report) -> str:
    crit = sum(1 for i in r.attention if i.worst == "critical")
    high = sum(1 for i in r.attention if i.worst == "high")
    if "suppliers" not in r.present:
        status = "supplier data missing"
    elif crit or high:
        status = f"{crit} critical, {high} high"
    else:
        status = "no offenses"
    return f"FSVP supplier report: {r.config.label()} ({status}; API {r.health.status.lower()})"[:200]


def body_html(r: Report) -> str:
    e = escape
    td = 'style="padding:6px 8px;border-bottom:1px solid #e3e6eb;vertical-align:top;font-size:13px"'
    th = ('style="padding:6px 8px;border-bottom:1px solid #e3e6eb;text-align:left;font-size:11px;'
          'color:#5b6474;text-transform:uppercase"')
    parts = [
        '<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:680px;color:#111827">',
        f'<h2 style="margin:0 0 4px;color:#1f3a5f">{e(r.config.company_name)} · FSVP supplier report</h2>',
        f'<p style="margin:0 0 14px;color:#5b6474;font-size:13px">Period: <strong>{e(r.config.label())}</strong>'
        f' · Data as of {e(fmt_dt(r.exported_at)) if r.exported_at else "unknown export time"}</p>',
    ]

    important = [a for a in r.assumptions if a.important]
    if important:
        items = "".join(f"<li>{e(a.text)}</li>" for a in important)
        parts.append('<div style="border-left:4px solid #b42318;background:#fdecea;padding:8px 12px;'
                     f'margin:0 0 14px;font-size:13px"><strong>Read with these caveats:</strong>'
                     f'<ul style="margin:4px 0;padding-left:18px">{items}</ul></div>')

    parts.append('<h3 style="margin:14px 0 6px;font-size:15px">Offenses requiring attention, most serious first</h3>')
    if "suppliers" not in r.present:
        parts.append('<p style="border:2px dashed #a15c07;background:#fef4e5;padding:8px 12px">'
                     '<strong>PLACEHOLDER</strong>: no supplier data was supplied for this report.</p>')
    elif not r.attention:
        parts.append('<p style="border-left:4px solid #067647;background:#e7f6ee;padding:8px 12px">'
                     'No offenses or open critical/warning alerts for active suppliers in this period.</p>')
    else:
        rows = []
        for n, i in enumerate(r.attention, 1):
            note = "" if i.match == "confirmed" else (
                '<br><span style="font-size:11px;color:#a15c07">'
                + ("match unconfirmed" if i.match == "unconfirmed" else "some matches unconfirmed") + "</span>")
            counts = ", ".join(f"{v} {k.lower()}{'' if v == 1 else 's'}" for k, v in i.counts.items())
            rows.append(
                f"<tr><td {td}>{n}</td><td {td}><strong>{e(i.supplier)}</strong> "
                f'<span style="color:#5b6474">{e(i.country)}</span>{note}</td>'
                f"<td {td}>{_pill(SEVERITY_LABEL[i.worst], _SEV_STYLE[i.worst])}</td>"
                f"<td {td}>{e(i.headline)}"
                + (f'<br><span style="font-size:12px;color:#5b6474">{e(counts)}</span>' if counts else "")
                + f"</td><td {td}>{e(i.action)}</td></tr>")
        parts.append('<table style="border-collapse:collapse;width:100%">'
                     f"<tr><th {th}>#</th><th {th}>Supplier</th><th {th}>Severity</th>"
                     f"<th {th}>Most serious item</th><th {th}>Action needed</th></tr>{''.join(rows)}</table>")
        if r.clear_active:
            parts.append(f'<p style="font-size:13px">No offenses for the other {len(r.clear_active)} active '
                         f"supplier(s): {e(', '.join(r.clear_active))}.</p>")
    if r.archived_attention.get("suppliers"):
        a = r.archived_attention
        parts.append(f'<p style="font-size:12px;color:#5b6474">Not shown: {a["suppliers"]} archived supplier(s) '
                     f'with {a["events"]} offense record(s) on file ({a["critical_events"]} critical).</p>')

    h = r.health
    parts.append('<h3 style="margin:16px 0 6px;font-size:15px">API &amp; FDA data feed health '
                 + _pill(h.status, _HEALTH_STYLE.get(h.status, "background:#fef4e5;color:#a15c07")) + "</h3>")
    lines = [e(h.reason)] if h.reason else []
    if h.provided_runs:
        lines.append(f"FDA monitor runs: {h.runs_ok} of {h.runs_total} completed OK"
                     + (f", {h.runs_failed} failed" if h.runs_failed else "") + ".")
    for f in h.real_failures[:3]:
        lines.append(f"Failing: {e(f.check)} ({f.count}×)")
    parts.append('<ul style="margin:4px 0;padding-left:18px;font-size:13px">'
                 + "".join(f"<li>{x}</li>" for x in lines) + "</ul>")

    parts.append(f'<p style="font-size:13px">{len(r.issues)} data-quality issue(s) flagged. The full report '
                 "(summary, every supplier's status, data quality and method) is attached.</p>")
    parts.append('<p style="font-size:11px;color:#5b6474;margin-top:20px">Generated by the Vettly report '
                 'generator. <a href="https://fsvp-monitor.vercel.app">Open Vettly</a></p></div>')
    return "".join(parts)


def build_payload(r: Report, attachments: Optional[list[Path]] = None) -> dict:
    """Return {subject, html, attachments:[{filename, content(base64)}]}. Raises ValueError if too large."""
    html = body_html(r)
    if len(html) > MAX_HTML:
        raise ValueError(f"email body is {len(html)} characters; limit is {MAX_HTML}")
    files, total = [], 0
    for p in attachments or []:
        data = Path(p).read_bytes()
        total += len(data)
        files.append({"filename": Path(p).name, "content": base64.b64encode(data).decode("ascii")})
    if total > MAX_ATTACH_BYTES:
        raise ValueError(f"attachments total {total} bytes; limit is {MAX_ATTACH_BYTES}")
    return {"subject": subject(r), "html": html, "attachments": files}


def write_payload(payload: dict, path: Path) -> Path:
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return path


def sql_statement(payload: dict) -> str:
    """The SQL that queues the email, with the JSON safely dollar-quoted."""
    body = json.dumps(payload, ensure_ascii=False)
    tag = "vettly"
    while f"${tag}$" in body:
        tag += "x"
    return f"select private.send_monthly_report(${tag}${body}${tag}$::jsonb);"
