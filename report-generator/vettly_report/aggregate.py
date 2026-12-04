"""Turn a validated Dataset into the numbers and lists the report shows.

Nothing here formats text for display beyond short labels; rendering lives
in render.py. Every function is deterministic for a given Dataset + config.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Optional

from . import classify as C
from .config import ReportConfig
from .load import Alert, Dataset, FdaEvent, Supplier

# ----------------------------------------------------------- data shapes --


@dataclass
class EventRow:
    supplier: str
    supplier_active: bool
    severity: str
    source_label: str
    event_date: Optional[date]
    classification: str
    summary: str
    match_status: str
    external_id: str
    url: Optional[str]


@dataclass
class AttentionItem:
    supplier_id: str
    supplier: str
    country: str
    worst: str
    match: str  # "confirmed", "unconfirmed", or "mixed"
    counts: dict[str, int]  # source label -> offense events in period
    recent: int  # offense events within recent_years of reference date
    latest: Optional[date]
    open_alerts: dict[str, int]  # "critical"/"warning" -> count
    reevaluation: Optional[str]
    headline: str
    action: str
    sort_key: tuple = field(repr=False, default=())


@dataclass
class CheckFailure:
    check: str
    count: int
    last_detail: str
    last_seen: Optional[datetime]


@dataclass
class HealthSummary:
    status: str  # Healthy / Degraded / Down / No data / Not provided
    reason: str
    latest_at: Optional[datetime] = None
    latest_raw_status: Optional[str] = None
    checks_total: int = 0  # health-check snapshots in period
    snapshots_raw_fail: int = 0
    snapshots_fail_after_exclusions: int = 0
    pass_rate: Optional[float] = None
    false_positives: int = 0
    real_failures: list[CheckFailure] = field(default_factory=list)
    observations: list[str] = field(default_factory=list)
    runs_total: int = 0
    runs_ok: int = 0
    runs_failed: int = 0
    runs_with_notes: int = 0
    run_notes: list[dict] = field(default_factory=list)
    last_run_at: Optional[datetime] = None
    last_run_suppliers: Optional[int] = None
    provided_health: bool = False
    provided_runs: bool = False


@dataclass
class SupplierStatus:
    name: str
    country: str
    fei: str
    scope: str  # Active / Archived
    fsvp_status: str
    overall: str  # Action required / Review / No issues found / Not monitored / FSVP not required
    worst: Optional[str]
    confirmed: int
    unconfirmed: int
    open_alerts: int
    reevaluation: Optional[str]
    last_checked: Optional[datetime]
    last_evaluation: Optional[date]
    next_due: Optional[date]
    facilities: int


@dataclass
class Report:
    config: ReportConfig
    generated_at: datetime
    exported_at: Optional[datetime]
    reference_date: date
    present: set[str]
    attention: list[AttentionItem]
    clear_active: list[str]
    archived_attention: dict
    health: HealthSummary
    summary: dict
    reportable_events: list[EventRow]
    supplier_status: list[SupplierStatus]
    issues: list[dict]
    data_span: dict
    assumptions: list[str] = field(default_factory=list)


# --------------------------------------------------------------- helpers --

def reference_date(ds: Dataset, cfg: ReportConfig, now: datetime) -> date:
    if cfg.period_end:
        return cfg.period_end
    if ds.exported_at:
        return ds.exported_at.date()
    return now.date()


def _years_before(d: date, years: int) -> date:
    try:
        return d.replace(year=d.year - years)
    except ValueError:  # 29 Feb
        return d.replace(year=d.year - years, day=28)


def _dt_in_period(cfg: ReportConfig, dt: Optional[datetime]) -> bool:
    return cfg.in_period(dt.date()) if dt else False


def event_in_scope(cfg: ReportConfig, e: FdaEvent) -> bool:
    """In the period, or undated (undated events are never silently dropped)."""
    return e.event_date is None or cfg.in_period(e.event_date)


def event_sort_key(sev: str, match: str, d: Optional[date]) -> tuple:
    """Most serious first: severity, then confirmed before unconfirmed, then
    newest first; undated events last within their group."""
    return (C.SEVERITY_RANK[sev], C.MATCH_RANK[match], 0 if d else 1,
            -(d.toordinal() if d else 0))


# ----------------------------------------------------------- aggregation --

def build_report(ds: Dataset, cfg: ReportConfig, now: Optional[datetime] = None) -> Report:
    now = now or datetime.now(timezone.utc)
    ref = reference_date(ds, cfg, now)
    recent_from = _years_before(ref, cfg.recent_years)

    events_by_sup: dict[str, list[FdaEvent]] = defaultdict(list)
    for e in ds.events:
        events_by_sup[e.supplier_id].append(e)
    alerts_by_sup: dict[Optional[str], list[Alert]] = defaultdict(list)
    for a in ds.alerts:
        alerts_by_sup[a.supplier_id].append(a)

    attention: list[AttentionItem] = []
    archived = {"suppliers": 0, "events": 0, "critical_events": 0, "names": []}
    statuses: list[SupplierStatus] = []

    for s in ds.suppliers:
        evs = [e for e in events_by_sup.get(s.id, []) if event_in_scope(cfg, e)]
        offense_evs = [e for e in evs if C.is_offense_event(e)]
        offense_alerts = [a for a in alerts_by_sup.get(s.id, []) if C.is_offense_alert(a)]
        rejected = sum(1 for e in events_by_sup.get(s.id, []) if e.match_status == "rejected")
        stale = s.reevaluation_required and not offense_evs and rejected > 0
        if stale and s.active:
            ds.issues.add("consistency", s.name,
                          f"flagged for reevaluation, but all {rejected} FDA record(s) matched to this "
                          "supplier were rejected as a different company",
                          "listed on page 1 with action to clear or justify the flag")
        item = _attention_item(s, offense_evs, offense_alerts, recent_from, stale_rejected=rejected if stale else 0)

        if item and s.active:
            attention.append(item)
        elif item:
            archived["suppliers"] += 1
            archived["events"] += len(offense_evs)
            archived["critical_events"] += sum(1 for e in offense_evs
                                               if C.event_severity(e) == C.CRITICAL)
            archived["names"].append(s.name)
        statuses.append(_status_row(s, offense_evs, offense_alerts, item))

    attention.sort(key=lambda i: i.sort_key)
    flagged = {i.supplier_id for i in attention}
    clear_active = sorted((s.name for s in ds.suppliers if s.active and s.id not in flagged), key=str.lower)
    statuses.sort(key=lambda r: (0 if r.scope == "Active" else 1,
                                 _OVERALL_RANK.get(r.overall, 9),
                                 C.SEVERITY_RANK.get(r.worst, 9) if r.worst else 9,
                                 -r.confirmed, -r.open_alerts, r.name.lower()))

    reportable = [
        _event_row(e, ds) for e in ds.events
        if event_in_scope(cfg, e) and C.is_offense_event(e)
        and (ds.supplier(e.supplier_id) is None or ds.supplier(e.supplier_id).active)
    ]
    # Same supplier order as page 1, then most serious event first.
    rank = {i.supplier: n for n, i in enumerate(attention)}
    reportable.sort(key=lambda r: (rank.get(r.supplier, len(rank)), r.supplier.lower())
                    + event_sort_key(r.severity, r.match_status, r.event_date))

    unattributed_alerts = [a for a in alerts_by_sup.get(None, []) if C.is_offense_alert(a)]

    return Report(
        config=cfg, generated_at=now, exported_at=ds.exported_at, reference_date=ref,
        present=set(ds.present), attention=attention, clear_active=clear_active,
        archived_attention=archived,
        health=summarise_health(ds, cfg),
        summary=_summary(ds, cfg, unattributed_alerts),
        reportable_events=reportable, supplier_status=statuses,
        issues=[i.as_row() for i in ds.issues.issues],
        data_span=_data_span(ds),
    )


def _attention_item(s: Supplier, evs: list[FdaEvent], alerts: list[Alert],
                    recent_from: date, stale_rejected: int = 0) -> Optional[AttentionItem]:
    if not evs and not alerts and not s.reevaluation_required:
        return None
    sevs = [C.event_severity(e) for e in evs] + [C.alert_severity(a) for a in alerts]
    if s.reevaluation_required:
        sevs.append(C.HIGH)
    worst = C.worst(sevs) or C.HIGH

    matches = {e.match_status for e in evs}
    if not matches or matches == {"confirmed"}:
        match = "confirmed"
    elif matches == {"unconfirmed"}:
        match = "unconfirmed"
    else:
        match = "mixed"
    # For ordering, a supplier's best (most certain) evidence at its worst severity counts.
    worst_evs = [e for e in evs if C.event_severity(e) == worst]
    best_match = min((C.MATCH_RANK[e.match_status] for e in worst_evs), default=0)

    counts = Counter(C.SOURCE_LABEL.get(e.source, e.source) for e in evs)
    recent = sum(1 for e in evs if e.event_date and e.event_date >= recent_from)
    dated = [e.event_date for e in evs if e.event_date]
    latest = max(dated) if dated else None
    open_alerts = Counter(a.severity for a in alerts)

    top = sorted(evs, key=lambda e: event_sort_key(C.event_severity(e), e.match_status, e.event_date))
    if top:
        e = top[0]
        headline = f"{C.SOURCE_LABEL.get(e.source, e.source)}"
        if e.classification:
            headline += f" ({e.classification})"
        headline += f", {e.event_date.isoformat() if e.event_date else 'date not recorded'}"
        if e.match_status == "unconfirmed":
            headline += ", match unconfirmed"
    elif alerts:
        headline = sorted(alerts, key=lambda a: C.SEVERITY_RANK[C.alert_severity(a)])[0].title
    else:
        headline = s.reevaluation_reason or "Reevaluation required"

    action = _action_text(worst, match, s, recent, bool(evs), alerts, stale_rejected)
    key = (C.SEVERITY_RANK[worst], best_match, 0 if recent else 1,
           -(latest.toordinal() if latest else 0), s.name.lower())
    return AttentionItem(
        supplier_id=s.id, supplier=s.name, country=s.country or "-", worst=worst, match=match,
        counts=dict(counts.most_common()), recent=recent, latest=latest,
        open_alerts={"critical": open_alerts.get("critical", 0),
                     "warning": open_alerts.get("warning", 0)},
        reevaluation=s.reevaluation_reason if s.reevaluation_required else None,
        headline=headline, action=action, sort_key=key,
    )


def _action_text(worst: str, match: str, s: Supplier, recent: int, has_events: bool,
                 alerts: list[Alert], stale_rejected: int = 0) -> str:
    parts = []
    if stale_rejected:
        parts.append(f"Reevaluation flag looks stale: all {stale_rejected} FDA match(es) were rejected; "
                     "clear the flag or record why it stays")
    if match in ("unconfirmed", "mixed") and has_events:
        parts.append("Confirm or reject name-matched FDA records")
    if worst == C.CRITICAL and has_events and match != "unconfirmed":
        parts.append("Review FDA action and supplier corrective response")
    if s.reevaluation_required and not stale_rejected:
        parts.append("Complete FSVP reevaluation")
    if alerts and not has_events and not stale_rejected:
        parts.append(f"Resolve {len(alerts)} open alert(s)")
    if worst == C.HIGH and not parts:
        parts.append("Review citations at next evaluation" if not recent
                     else "Review recent citations with supplier")
    return "; ".join(parts) or "Review"


_OVERALL_RANK = {"Action required": 0, "Review": 1, "Not monitored": 2,
                 "No issues found": 3, "FSVP not required": 4}


def _status_row(s: Supplier, evs: list[FdaEvent], alerts: list[Alert],
                item: Optional[AttentionItem]) -> SupplierStatus:
    confirmed = sum(1 for e in evs if e.match_status == "confirmed")
    unconfirmed = sum(1 for e in evs if e.match_status == "unconfirmed")
    crit_confirmed = any(C.event_severity(e) == C.CRITICAL and e.match_status == "confirmed"
                         for e in evs)
    if (s.fsvp_status or "") == "not_required" and not item:
        overall = "FSVP not required"
    elif crit_confirmed or s.reevaluation_required or any(a.severity == "critical" for a in alerts):
        overall = "Action required"
    elif item:
        overall = "Review"
    elif s.last_checked_at is None:
        overall = "Not monitored"
    else:
        overall = "No issues found"
    return SupplierStatus(
        name=s.name, country=s.country or "-", fei=s.fei_number or "-",
        scope="Active" if s.active else "Archived",
        fsvp_status=(s.fsvp_status or "not recorded").replace("_", " "),
        overall=overall, worst=item.worst if item else None,
        confirmed=confirmed, unconfirmed=unconfirmed, open_alerts=len(alerts),
        reevaluation=s.reevaluation_reason if s.reevaluation_required else None,
        last_checked=s.last_checked_at, last_evaluation=s.last_evaluation_date,
        next_due=s.next_evaluation_due, facilities=s.facility_count,
    )


def _event_row(e: FdaEvent, ds: Dataset) -> EventRow:
    s = ds.supplier(e.supplier_id)
    return EventRow(
        supplier=s.name if s else f"(unknown supplier {e.supplier_id[:8]})",
        supplier_active=bool(s and s.active), severity=C.event_severity(e),
        source_label=C.SOURCE_LABEL.get(e.source, e.source), event_date=e.event_date,
        classification=e.classification, summary=e.summary, match_status=e.match_status,
        external_id=e.external_id, url=e.url,
    )


def _summary(ds: Dataset, cfg: ReportConfig, unattributed_alerts: list[Alert]) -> dict:
    active = [s for s in ds.suppliers if s.active]
    archived = [s for s in ds.suppliers if not s.active]
    active_ids = {s.id for s in active}
    scoped = [e for e in ds.events if event_in_scope(cfg, e)]
    before = [e for e in ds.events if e.event_date and not cfg.in_period(e.event_date)]

    def tally(evs):
        by_sev = Counter(C.event_severity(e) for e in evs if e.match_status != "rejected")
        return {
            "total": len(evs),
            "rejected": sum(1 for e in evs if e.match_status == "rejected"),
            "confirmed": sum(1 for e in evs if e.match_status == "confirmed"),
            "unconfirmed": sum(1 for e in evs if e.match_status == "unconfirmed"),
            "undated": sum(1 for e in evs if e.event_date is None),
            "by_severity": {k: by_sev.get(k, 0) for k in (C.CRITICAL, C.HIGH, C.INFO)},
            "by_source": dict(Counter(C.SOURCE_LABEL.get(e.source, e.source)
                                      for e in evs if e.match_status != "rejected").most_common()),
        }

    alerts_scope = [a for a in ds.alerts if a.created_at is None or _dt_in_period(cfg, a.created_at)]
    open_alerts = [a for a in ds.alerts if a.is_open]
    return {
        "suppliers_total": len(ds.suppliers),
        "suppliers_active": len(active),
        "suppliers_archived": len(archived),
        "fsvp_status_active": dict(Counter((s.fsvp_status or "not recorded").replace("_", " ")
                                           for s in active).most_common()),
        "reevaluation_active": sum(1 for s in active if s.reevaluation_required),
        "active_without_fei": sum(1 for s in active if not s.fei_number),
        "active_never_checked": sum(1 for s in active if s.last_checked_at is None),
        "events_active": tally([e for e in scoped if e.supplier_id in active_ids]),
        "events_archived": tally([e for e in scoped if e.supplier_id not in active_ids]),
        "events_before_period": len(before),
        "new_events_discovered": sum(1 for e in ds.events if _dt_in_period(cfg, e.first_seen_at)),
        "alerts_created_in_period": len(alerts_scope),
        "alerts_open": {
            "critical": sum(1 for a in open_alerts if a.severity == "critical"),
            "warning": sum(1 for a in open_alerts if a.severity == "warning"),
            "info": sum(1 for a in open_alerts if a.severity == "info"),
        },
        "alerts_open_active": sum(1 for a in open_alerts if a.supplier_id in active_ids),
        "alerts_resolved": sum(1 for a in ds.alerts if not a.is_open),
        "alerts_unattributed_open": len(unattributed_alerts),
    }


def _data_span(ds: Dataset) -> dict:
    dates = [e.event_date for e in ds.events if e.event_date]
    first_seen = [e.first_seen_at for e in ds.events if e.first_seen_at]
    runs = [r.started_at for r in ds.monitor_runs if r.started_at]
    hcs = [h.checked_at for h in ds.health_checks if h.checked_at]
    return {
        "event_first": min(dates) if dates else None,
        "event_last": max(dates) if dates else None,
        "monitoring_first": min(runs + first_seen) if (runs or first_seen) else None,
        "health_first": min(hcs) if hcs else None,
        "health_last": max(hcs) if hcs else None,
    }


# ---------------------------------------------------------------- health --

def _is_false_positive(cfg: ReportConfig, check: dict) -> bool:
    return any(check["check"] == name and needle in check["detail"]
               for name, needle in cfg.false_positive_checks)


def summarise_health(ds: Dataset, cfg: ReportConfig) -> HealthSummary:
    h = HealthSummary(status="Not provided", reason="",
                      provided_health="health_checks" in ds.present,
                      provided_runs="monitor_runs" in ds.present)
    snaps = [x for x in ds.health_checks if _dt_in_period(cfg, x.checked_at)]
    runs = [r for r in ds.monitor_runs if r.started_at is None or _dt_in_period(cfg, r.started_at)]

    # --- monitor runs (the FDA data feed) ---
    h.runs_total = len(runs)
    h.runs_ok = sum(1 for r in runs if r.status == "ok")
    h.runs_failed = sum(1 for r in runs if r.status not in ("ok", "running"))
    notes: dict[str, dict] = {}
    for r in runs:
        if r.errors:
            h.runs_with_notes += 1
        for err in r.errors:
            if isinstance(err, dict):
                text = err.get("note") or err.get("error") or err.get("message") or err
            else:
                text = err
            text = str(text)[:200]
            n = notes.setdefault(text, {"note": text, "count": 0, "first": r.started_at, "last": r.started_at})
            n["count"] += 1
            if r.started_at and (n["first"] is None or r.started_at < n["first"]):
                n["first"] = r.started_at
            if r.started_at and (n["last"] is None or r.started_at > n["last"]):
                n["last"] = r.started_at
    h.run_notes = sorted(notes.values(), key=lambda n: -n["count"])
    if runs:
        last = max((r for r in runs if r.started_at), key=lambda r: r.started_at, default=None)
        if last:
            h.last_run_at, h.last_run_suppliers = last.started_at, last.suppliers_checked

    # --- health-check snapshots (the app/API self-test) ---
    if not h.provided_health and not h.provided_runs:
        h.reason = "No API health or monitor-run data was supplied."
        return h
    if h.provided_health and not snaps:
        h.status, h.reason = "No data", "No health checks were recorded in the reporting period."
    failures: dict[str, CheckFailure] = {}
    obs: set[str] = set()
    for snap in snaps:
        h.checks_total += 1
        if snap.status != "ok":
            h.snapshots_raw_fail += 1
        real_fail = False
        for c in snap.checks:
            if c["status"] == "ok":
                # Expected HTTP codes are defined by the health check itself (e.g. supplier-upload
                # answers a dummy-token ping with 404), so a passing check is taken at face value.
                continue
            if _is_false_positive(cfg, c):
                h.false_positives += 1
                continue
            real_fail = True
            f = failures.setdefault(c["check"], CheckFailure(c["check"], 0, "", None))
            f.count += 1
            if f.last_seen is None or snap.checked_at >= f.last_seen:
                f.last_seen, f.last_detail = snap.checked_at, c["detail"]
        if not snap.checks and snap.status != "ok":
            real_fail = True  # overall fail with no detail: cannot be excused
            f = failures.setdefault("(no check detail recorded)", CheckFailure("(no check detail recorded)", 0, "", None))
            f.count += 1
            f.last_seen = snap.checked_at
        if real_fail:
            h.snapshots_fail_after_exclusions += 1
    h.real_failures = sorted(failures.values(), key=lambda f: (-f.count, f.check))
    h.observations = sorted(obs)

    if snaps:
        latest = snaps[-1]
        h.latest_at, h.latest_raw_status = latest.checked_at, latest.status
        h.pass_rate = 1 - h.snapshots_fail_after_exclusions / h.checks_total
        latest_real_fail = any(c["status"] != "ok" and not _is_false_positive(cfg, c)
                               for c in latest.checks) or (not latest.checks and latest.status != "ok")
        if latest_real_fail:
            h.status = "Down" if h.pass_rate < cfg.degraded_pass_rate else "Degraded"
            h.reason = "The most recent health check has failing checks."
        elif h.pass_rate >= cfg.healthy_pass_rate:
            h.status = "Healthy"
            h.reason = "All checks passing in the latest health check"
            if h.false_positives:
                h.reason += (f"; {h.false_positives} recorded failure(s) were the health-check job "
                             "reporting its own in-progress run (known false positive)")
            h.reason += "."
        else:
            h.status = "Degraded"
            h.reason = "Latest check passes, but checks failed earlier in the period."
    if h.runs_failed and h.status in ("Healthy", "No data", "Not provided"):
        h.status, h.reason = "Degraded", f"{h.runs_failed} FDA monitor run(s) failed in the period."
    if not h.provided_health and h.provided_runs and h.status == "Not provided":
        h.status = "Healthy" if not h.runs_failed and runs else "No data"
        h.reason = "Based on FDA monitor runs only; health-check data not supplied."
    return h
