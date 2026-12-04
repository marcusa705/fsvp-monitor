"""Load and validate the input export.

Input contract: one JSON object whose keys are section names, each holding a
list of records (see README "Input format"). A directory of per-section JSON
files (`suppliers.json`, `fda_events.json`, ...) is accepted too.

Rules:
* A section key that is missing or null is ABSENT: the report shows a
  placeholder for it and the assumptions block says so.
* A section that is present but an empty list means "none recorded" and is
  reported as such (not as a placeholder).
* Bad records are never silently dropped or repaired with invented values.
  Each problem is logged as an Issue that appears in the report; the record
  is either kept with the bad field set to None, or excluded when it cannot
  be attributed (for example an event with no supplier).
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Optional

from .config import IssueLog

SECTIONS = ("suppliers", "fda_events", "alerts", "health_checks", "monitor_runs", "facilities")

KNOWN_EVENT_SOURCES = {
    "inspection", "citation", "warning_letter", "compliance_action",
    "import_refusal", "import_alert", "recall",
}
KNOWN_ALERT_SEVERITIES = {"critical", "warning", "info"}
KNOWN_ALERT_STATUSES = {"open", "acknowledged", "resolved", "dismissed"}


class InputError(Exception):
    """Raised only when the input cannot be read at all (not for bad records)."""


# ---------------------------------------------------------------- models --

@dataclass
class Supplier:
    id: str
    name: str
    country: Optional[str] = None
    fei_number: Optional[str] = None
    fsvp_status: Optional[str] = None
    risk_level: Optional[str] = None
    last_evaluation_date: Optional[date] = None
    next_evaluation_due: Optional[date] = None
    last_checked_at: Optional[datetime] = None
    reevaluation_required: bool = False
    reevaluation_reason: Optional[str] = None
    import_alert_checked_at: Optional[datetime] = None
    archived_at: Optional[datetime] = None
    hidden_at: Optional[datetime] = None
    facility_count: int = 0

    @property
    def active(self) -> bool:
        return self.archived_at is None and self.hidden_at is None


@dataclass
class FdaEvent:
    id: str
    supplier_id: str
    source: str
    event_date: Optional[date]
    classification: str = ""
    summary: str = ""
    external_id: str = ""
    url: Optional[str] = None
    needs_match_review: bool = False
    match_rejected: bool = False
    first_seen_at: Optional[datetime] = None

    @property
    def match_status(self) -> str:
        if self.match_rejected:
            return "rejected"
        if self.needs_match_review:
            return "unconfirmed"
        return "confirmed"


@dataclass
class Alert:
    id: str
    supplier_id: Optional[str]
    severity: str
    status: str
    kind: str
    title: str
    created_at: Optional[datetime] = None
    due_on: Optional[date] = None

    @property
    def is_open(self) -> bool:
        return self.status not in ("resolved", "dismissed")


@dataclass
class HealthCheck:
    id: str
    checked_at: Optional[datetime]
    status: str
    checks: list[dict] = field(default_factory=list)


@dataclass
class MonitorRun:
    id: str
    started_at: Optional[datetime]
    finished_at: Optional[datetime]
    status: str
    suppliers_checked: Optional[int]
    new_events: Optional[int]
    errors: list[Any] = field(default_factory=list)


@dataclass
class Dataset:
    suppliers: list[Supplier] = field(default_factory=list)
    events: list[FdaEvent] = field(default_factory=list)
    alerts: list[Alert] = field(default_factory=list)
    health_checks: list[HealthCheck] = field(default_factory=list)
    monitor_runs: list[MonitorRun] = field(default_factory=list)
    present: set[str] = field(default_factory=set)  # sections supplied in input
    exported_at: Optional[datetime] = None
    issues: IssueLog = field(default_factory=IssueLog)

    def supplier(self, sid: str) -> Optional[Supplier]:
        return self._by_id.get(sid) if hasattr(self, "_by_id") else None

    def index(self) -> None:
        self._by_id = {s.id: s for s in self.suppliers}


# --------------------------------------------------------------- parsing --

def parse_date(value: Any) -> Optional[date]:
    """Parse ISO date or datetime strings. Returns None for empty input.

    Raises ValueError for non-empty values that are not valid dates, so the
    caller can log the issue.
    """
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if not isinstance(value, str):
        raise ValueError(f"not a date string: {value!r}")
    return date.fromisoformat(value[:10])


def parse_datetime(value: Any) -> Optional[datetime]:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        v = value.strip().replace("Z", "+00:00").replace(" ", "T", 1)
        # Python <3.11 cannot parse fractional seconds of arbitrary length.
        if "." in v:
            head, _, rest = v.partition(".")
            frac = "".join(ch for ch in rest if ch.isdigit())
            tz = rest[len(frac):]
            v = f"{head}.{(frac + '000000')[:6]}{tz}"
        dt = datetime.fromisoformat(v)
    else:
        raise ValueError(f"not a datetime string: {value!r}")
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _str(value: Any) -> Optional[str]:
    if value is None:
        return None
    s = str(value).strip()
    return s or None


def _bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in ("true", "t", "1", "yes")
    return bool(value)


class _Parser:
    """Field accessors that log problems instead of raising."""

    def __init__(self, issues: IssueLog, section: str, rec: dict, rid: str):
        self.issues, self.section, self.rec, self.rid = issues, section, rec, rid

    def date(self, key: str) -> Optional[date]:
        try:
            return parse_date(self.rec.get(key))
        except (ValueError, TypeError):
            self.issues.add(self.section, self.rid, f"invalid {key}: {self.rec.get(key)!r}",
                            f"{key} treated as not recorded")
            return None

    def datetime(self, key: str) -> Optional[datetime]:
        try:
            return parse_datetime(self.rec.get(key))
        except (ValueError, TypeError):
            self.issues.add(self.section, self.rid, f"invalid {key}: {self.rec.get(key)!r}",
                            f"{key} treated as not recorded")
            return None

    def int(self, key: str) -> Optional[int]:
        v = self.rec.get(key)
        if v is None or v == "":
            return None
        try:
            return int(v)
        except (ValueError, TypeError):
            self.issues.add(self.section, self.rid, f"invalid {key}: {v!r}",
                            f"{key} treated as not recorded")
            return None


# ---------------------------------------------------------------- loader --

def read_raw(path: str | Path) -> dict:
    """Read a JSON export file or a directory of per-section JSON files."""
    p = Path(path)
    if not p.exists():
        raise InputError(f"input not found: {p}")
    if p.is_dir():
        raw: dict = {}
        for name in SECTIONS + ("meta",):
            f = p / f"{name}.json"
            if f.exists():
                raw[name] = _read_json(f)
        if not raw:
            raise InputError(f"no section files (e.g. suppliers.json) found in {p}")
        meta = raw.pop("meta", None)
        if isinstance(meta, dict):
            raw.update({k: v for k, v in meta.items() if k not in SECTIONS})
        return raw
    data = _read_json(p)
    if not isinstance(data, dict):
        raise InputError("top-level JSON must be an object keyed by section name")
    return data


def _read_json(f: Path) -> Any:
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        raise InputError(f"{f.name} is not valid JSON: {e}") from e


def build_dataset(raw: dict) -> Dataset:
    """Validate raw sections into a Dataset. Never raises on bad records."""
    ds = Dataset()
    log = ds.issues

    try:
        ds.exported_at = parse_datetime(raw.get("exported_at"))
    except (ValueError, TypeError):
        log.add("meta", "exported_at", f"invalid exported_at: {raw.get('exported_at')!r}",
                "export time treated as unknown")

    sections: dict[str, list] = {}
    for name in SECTIONS:
        val = raw.get(name)
        if val is None:
            continue
        if not isinstance(val, list):
            log.add(name, "-", f"section is {type(val).__name__}, expected a list",
                    "section treated as not provided")
            continue
        sections[name] = val
        ds.present.add(name)

    # Facilities only contribute a count per supplier.
    fac_count: dict[str, int] = {}
    for i, rec in enumerate(sections.get("facilities", [])):
        if not isinstance(rec, dict):
            log.add("facilities", f"row {i}", "record is not an object", "record skipped")
            continue
        if rec.get("archived_at"):
            continue
        sid = _str(rec.get("supplier_id"))
        if sid:
            fac_count[sid] = fac_count.get(sid, 0) + 1

    seen: set[str] = set()
    for i, rec in enumerate(sections.get("suppliers", [])):
        s = _supplier(rec, i, log, seen)
        if s:
            s.facility_count = fac_count.get(s.id, 0)
            ds.suppliers.append(s)
    ds.index()
    known = {s.id for s in ds.suppliers}
    check_refs = "suppliers" in ds.present

    seen = set()
    for i, rec in enumerate(sections.get("fda_events", [])):
        e = _event(rec, i, log, seen)
        if not e:
            continue
        if check_refs and e.supplier_id not in known:
            log.add("fda_events", e.id, f"supplier_id {e.supplier_id} not in supplier list",
                    "event excluded (cannot be attributed)")
            continue
        ds.events.append(e)

    seen = set()
    for i, rec in enumerate(sections.get("alerts", [])):
        a = _alert(rec, i, log, seen)
        if not a:
            continue
        if check_refs and a.supplier_id and a.supplier_id not in known:
            log.add("alerts", a.id, f"supplier_id {a.supplier_id} not in supplier list",
                    "alert kept, shown as unattributed")
            a.supplier_id = None
        ds.alerts.append(a)

    for i, rec in enumerate(sections.get("health_checks", [])):
        h = _health(rec, i, log)
        if h:
            ds.health_checks.append(h)
    ds.health_checks.sort(key=lambda h: h.checked_at or datetime.min.replace(tzinfo=timezone.utc))

    for i, rec in enumerate(sections.get("monitor_runs", [])):
        r = _run(rec, i, log)
        if r:
            ds.monitor_runs.append(r)
    ds.monitor_runs.sort(key=lambda r: r.started_at or datetime.min.replace(tzinfo=timezone.utc))
    return ds


def load(path: str | Path) -> Dataset:
    return build_dataset(read_raw(path))


# ------------------------------------------------------ record builders --

def _rid(rec: Any, i: int, section: str, log: IssueLog, seen: set[str] | None) -> Optional[str]:
    if not isinstance(rec, dict):
        log.add(section, f"row {i}", "record is not an object", "record skipped")
        return None
    rid = _str(rec.get("id"))
    if not rid:
        log.add(section, f"row {i}", "missing id", "record skipped")
        return None
    if seen is not None:
        if rid in seen:
            log.add(section, rid, "duplicate id", "later copy skipped")
            return None
        seen.add(rid)
    return rid


def _supplier(rec: Any, i: int, log: IssueLog, seen: set[str]) -> Optional[Supplier]:
    rid = _rid(rec, i, "suppliers", log, seen)
    if not rid:
        return None
    p = _Parser(log, "suppliers", rec, rid)
    name = _str(rec.get("name"))
    if not name:
        log.add("suppliers", rid, "missing name", "shown as '(unnamed supplier)'")
        name = "(unnamed supplier)"
    return Supplier(
        id=rid, name=name, country=_str(rec.get("country")),
        fei_number=_str(rec.get("fei_number")), fsvp_status=_str(rec.get("fsvp_status")),
        risk_level=_str(rec.get("risk_level")),
        last_evaluation_date=p.date("last_evaluation_date"),
        next_evaluation_due=p.date("next_evaluation_due"),
        last_checked_at=p.datetime("last_checked_at"),
        reevaluation_required=_bool(rec.get("reevaluation_required")),
        reevaluation_reason=_str(rec.get("reevaluation_reason")),
        import_alert_checked_at=p.datetime("import_alert_checked_at"),
        archived_at=p.datetime("archived_at"), hidden_at=p.datetime("hidden_at"),
    )


def _event(rec: Any, i: int, log: IssueLog, seen: set[str]) -> Optional[FdaEvent]:
    rid = _rid(rec, i, "fda_events", log, seen)
    if not rid:
        return None
    p = _Parser(log, "fda_events", rec, rid)
    sid = _str(rec.get("supplier_id"))
    if not sid:
        log.add("fda_events", rid, "missing supplier_id", "event excluded (cannot be attributed)")
        return None
    source = (_str(rec.get("source")) or "").lower()
    if source not in KNOWN_EVENT_SOURCES:
        log.add("fda_events", rid, f"unknown source {rec.get('source')!r}",
                "kept as 'other' with informational severity")
        source = "other"
    ev_date = p.date("event_date")
    if ev_date is None and rec.get("event_date") in (None, ""):
        log.add("fda_events", rid, "missing event_date",
                "kept; excluded from date-based counts and listed last")
    return FdaEvent(
        id=rid, supplier_id=sid, source=source, event_date=ev_date,
        classification=_str(rec.get("classification")) or "",
        summary=_str(rec.get("summary")) or "", external_id=_str(rec.get("external_id")) or "",
        url=_str(rec.get("url")), needs_match_review=_bool(rec.get("needs_match_review")),
        match_rejected=_bool(rec.get("match_rejected")), first_seen_at=p.datetime("first_seen_at"),
    )


def _alert(rec: Any, i: int, log: IssueLog, seen: set[str]) -> Optional[Alert]:
    rid = _rid(rec, i, "alerts", log, seen)
    if not rid:
        return None
    p = _Parser(log, "alerts", rec, rid)
    sev = (_str(rec.get("severity")) or "").lower()
    if sev not in KNOWN_ALERT_SEVERITIES:
        log.add("alerts", rid, f"unknown severity {rec.get('severity')!r}",
                "treated as 'warning' so it is not hidden")
        sev = "warning"
    status = (_str(rec.get("status")) or "").lower()
    if status not in KNOWN_ALERT_STATUSES:
        log.add("alerts", rid, f"unknown status {rec.get('status')!r}",
                "treated as 'open' so it is not hidden")
        status = "open"
    return Alert(
        id=rid, supplier_id=_str(rec.get("supplier_id")), severity=sev, status=status,
        kind=_str(rec.get("kind")) or "other", title=_str(rec.get("title")) or "(untitled alert)",
        created_at=p.datetime("created_at"), due_on=p.date("due_on"),
    )


def _health(rec: Any, i: int, log: IssueLog) -> Optional[HealthCheck]:
    rid = _rid(rec, i, "health_checks", log, None)
    if not rid:
        return None
    p = _Parser(log, "health_checks", rec, rid)
    at = p.datetime("checked_at")
    if at is None:
        log.add("health_checks", rid, "missing checked_at", "record skipped")
        return None
    checks = rec.get("checks")
    clean: list[dict] = []
    if not isinstance(checks, list):
        log.add("health_checks", rid, "checks is not a list", "only overall status used")
    else:
        for c in checks:
            if isinstance(c, dict) and c.get("check"):
                clean.append({"check": str(c["check"]), "detail": str(c.get("detail") or ""),
                              "status": str(c.get("status") or "unknown").lower()})
            else:
                log.add("health_checks", rid, f"malformed check entry {c!r}"[:120], "entry skipped")
    return HealthCheck(id=rid, checked_at=at, status=(_str(rec.get("status")) or "unknown").lower(),
                       checks=clean)


def _run(rec: Any, i: int, log: IssueLog) -> Optional[MonitorRun]:
    rid = _rid(rec, i, "monitor_runs", log, None)
    if not rid:
        return None
    p = _Parser(log, "monitor_runs", rec, rid)
    errs = rec.get("errors")
    if errs is None:
        errs = []
    elif not isinstance(errs, list):
        errs = [errs]
    return MonitorRun(
        id=rid, started_at=p.datetime("started_at"), finished_at=p.datetime("finished_at"),
        status=(_str(rec.get("status")) or "unknown").lower(),
        suppliers_checked=p.int("suppliers_checked"), new_events=p.int("new_events"), errors=errs,
    )
