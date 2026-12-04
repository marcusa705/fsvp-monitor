"""Shared fixtures: small, hand-built inputs whose correct output is known."""

from __future__ import annotations

import copy
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

NOW = datetime(2026, 12, 4, 20, 0, tzinfo=timezone.utc)

BASE = {
    "exported_at": "2026-12-04T19:55:00+00:00",
    "suppliers": [
        {"id": "s-crit", "name": "Critical Co", "country": "TH", "fsvp_status": "pending",
         "last_checked_at": "2026-12-04T11:00:00+00:00", "reevaluation_required": True,
         "reevaluation_reason": "FDA import refusal"},
        {"id": "s-unconf", "name": "Unconfirmed Co", "country": "IN", "fsvp_status": "pending",
         "last_checked_at": "2026-12-04T11:00:00+00:00"},
        {"id": "s-high", "name": "High Co", "country": "PE", "fsvp_status": "approved",
         "last_checked_at": "2026-12-04T11:00:00+00:00"},
        {"id": "s-clean", "name": "Clean Co", "country": "PT", "fsvp_status": "approved",
         "last_checked_at": "2026-12-04T11:00:00+00:00", "last_evaluation_date": "2026-06-01"},
        {"id": "s-arch", "name": "Archived Co", "country": "BR", "fsvp_status": "pending",
         "archived_at": "2026-12-02T21:00:00+00:00"},
    ],
    "fda_events": [
        {"id": "e1", "supplier_id": "s-crit", "source": "import_refusal", "event_date": "2024-12-02",
         "classification": "Charges 83", "first_seen_at": "2026-11-28T12:00:00+00:00"},
        {"id": "e2", "supplier_id": "s-crit", "source": "citation", "event_date": "2024-08-07",
         "classification": "21 CFR 120.6(b)", "first_seen_at": "2026-11-28T12:00:00+00:00"},
        {"id": "e3", "supplier_id": "s-unconf", "source": "warning_letter", "event_date": "2026-03-01",
         "needs_match_review": True, "first_seen_at": "2026-11-28T12:00:00+00:00"},
        {"id": "e4", "supplier_id": "s-high", "source": "inspection", "event_date": "2018-03-09",
         "classification": "Voluntary Action Indicated (VAI)", "first_seen_at": "2026-12-02T12:00:00+00:00"},
        {"id": "e5", "supplier_id": "s-clean", "source": "inspection", "event_date": "2019-01-01",
         "classification": "No Action Indicated (NAI)", "first_seen_at": "2026-12-02T12:00:00+00:00"},
        {"id": "e6", "supplier_id": "s-clean", "source": "import_refusal", "event_date": "2025-01-01",
         "match_rejected": True, "first_seen_at": "2026-12-02T12:00:00+00:00"},
        {"id": "e7", "supplier_id": "s-arch", "source": "import_alert", "event_date": "2020-01-01",
         "first_seen_at": "2026-11-24T19:20:00+00:00"},
    ],
    "alerts": [
        {"id": "a1", "supplier_id": "s-crit", "severity": "critical", "status": "open", "kind": "fda",
         "title": "FDA import refusal", "created_at": "2026-11-28T12:00:00+00:00"},
        {"id": "a2", "supplier_id": "s-high", "severity": "warning", "status": "resolved", "kind": "fda",
         "title": "Form FDA 483 citation", "created_at": "2026-12-02T12:00:00+00:00"},
    ],
    "health_checks": [
        {"id": 1, "checked_at": "2026-12-03T18:00:00+00:00", "status": "fail", "checks": [
            {"check": "Last run: fsvp-health-check", "detail": "running at Dec 03 13:00 ET — ", "status": "fail"},
            {"check": "No stuck FDA runs", "detail": "0 unfinished", "status": "ok"}]},
        {"id": 2, "checked_at": "2026-12-04T18:00:00+00:00", "status": "fail", "checks": [
            {"check": "Last run: fsvp-health-check", "detail": "running at Dec 04 13:00 ET — ", "status": "fail"},
            {"check": "Server function responds: supplier-upload", "detail": "HTTP 404", "status": "ok"}]},
    ],
    "monitor_runs": [
        {"id": "r1", "started_at": "2026-11-24T19:18:00+00:00", "finished_at": "2026-11-24T19:19:00+00:00",
         "status": "ok", "suppliers_checked": 4, "new_events": 1,
         "errors": [{"note": "FDA Data Dashboard credentials not set; only openFDA recalls were checked"}]},
        {"id": "r2", "started_at": "2026-12-04T11:17:00+00:00", "finished_at": "2026-12-04T11:18:00+00:00",
         "status": "ok", "suppliers_checked": 4, "new_events": 0, "errors": []},
    ],
    "facilities": [
        {"id": "f1", "supplier_id": "s-high"}, {"id": "f2", "supplier_id": "s-high"},
        {"id": "f3", "supplier_id": "s-high", "archived_at": "2026-12-01T00:00:00+00:00"},
    ],
}


@pytest.fixture
def raw():
    return copy.deepcopy(BASE)


@pytest.fixture
def now():
    return NOW
