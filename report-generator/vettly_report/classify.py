"""Severity rules for FDA events and alerts.

These mirror the rules the Vettly app uses to colour records, so the report
and the app agree:

CRITICAL  warning letter, compliance action, import refusal, import alert
          (detention without physical examination), OAI inspection,
          Class I recall
HIGH      Form 483 citation, VAI inspection, Class II recall
INFO      NAI inspection, Class III recall, anything else

An "offense" is any CRITICAL or HIGH event, or any open critical/warning
alert. Events whose supplier match was rejected by a reviewer are never
offenses.
"""

from __future__ import annotations

import re

from .load import Alert, FdaEvent

CRITICAL, HIGH, INFO = "critical", "high", "info"
SEVERITY_RANK = {CRITICAL: 0, HIGH: 1, INFO: 2}
SEVERITY_LABEL = {CRITICAL: "Critical", HIGH: "High", INFO: "Info"}

# Match-status ranking: confirmed matches lead within a severity.
MATCH_RANK = {"confirmed": 0, "unconfirmed": 1, "rejected": 2}

SOURCE_LABEL = {
    "warning_letter": "Warning letter",
    "compliance_action": "Compliance action",
    "import_alert": "Import alert",
    "import_refusal": "Import refusal",
    "inspection": "Inspection",
    "citation": "Form 483 citation",
    "recall": "Recall",
    "other": "Other FDA record",
}

_ALWAYS_CRITICAL = {"warning_letter", "compliance_action", "import_refusal", "import_alert"}


def event_severity(e: FdaEvent) -> str:
    cls = e.classification or ""
    if e.source in _ALWAYS_CRITICAL:
        return CRITICAL
    if e.source == "inspection":
        if re.search(r"\bOAI\b|Official Action", cls, re.I):
            return CRITICAL
        if re.search(r"\bVAI\b|Voluntary Action", cls, re.I):
            return HIGH
        return INFO
    if e.source == "recall":
        if re.search(r"\bClass\s*I\b(?!I)", cls, re.I):
            return CRITICAL
        if re.search(r"\bClass\s*II\b(?!I)", cls, re.I):
            return HIGH
        return INFO
    if e.source == "citation":
        return HIGH
    return INFO


def alert_severity(a: Alert) -> str:
    return {"critical": CRITICAL, "warning": HIGH}.get(a.severity, INFO)


def is_offense_event(e: FdaEvent) -> bool:
    return e.match_status != "rejected" and event_severity(e) in (CRITICAL, HIGH)


def is_offense_alert(a: Alert) -> bool:
    return a.is_open and alert_severity(a) in (CRITICAL, HIGH)


def worst(severities) -> str | None:
    ranked = sorted(severities, key=lambda s: SEVERITY_RANK[s])
    return ranked[0] if ranked else None
