"""Report configuration: reporting period and rule settings.

Everything that changes *what the report says* lives here, so the rules are
explicit, testable, and printed in the report's assumptions block.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Optional


# Health checks known to report "fail" for a reason that is not an outage.
# The health-check job inspects its own last run while that run is still in
# progress, so "Last run: fsvp-health-check ... running" is always a fail.
DEFAULT_FALSE_POSITIVE_CHECKS: tuple[tuple[str, str], ...] = (
    ("Last run: fsvp-health-check", "running"),
)


@dataclass(frozen=True)
class ReportConfig:
    # Inclusive bounds. None means "open-ended" (start of data / export time).
    period_start: Optional[date] = None
    period_end: Optional[date] = None
    period_label: Optional[str] = None
    # FDA events within this many years of the period end count as "recent".
    recent_years: int = 3
    # (check name, substring of detail) pairs treated as known false positives.
    false_positive_checks: tuple[tuple[str, str], ...] = DEFAULT_FALSE_POSITIVE_CHECKS
    # Health: share of checks that must pass (after exclusions) for "Healthy".
    healthy_pass_rate: float = 0.99
    degraded_pass_rate: float = 0.90
    company_name: str = "VICS Foods"

    def label(self) -> str:
        if self.period_label:
            return self.period_label
        s = self.period_start.isoformat() if self.period_start else "start of records"
        e = self.period_end.isoformat() if self.period_end else "export date"
        return f"{s} to {e}"

    def in_period(self, d: Optional[date]) -> bool:
        if d is None:
            return False
        if self.period_start and d < self.period_start:
            return False
        if self.period_end and d > self.period_end:
            return False
        return True


@dataclass
class Issue:
    """A data-quality problem found while loading. Never fatal."""

    section: str
    record_id: str
    problem: str
    action: str  # what the generator did about it

    def as_row(self) -> dict:
        return {
            "section": self.section,
            "record_id": self.record_id,
            "problem": self.problem,
            "action": self.action,
        }


@dataclass
class IssueLog:
    issues: list[Issue] = field(default_factory=list)

    def add(self, section: str, record_id: object, problem: str, action: str) -> None:
        self.issues.append(Issue(section, str(record_id), problem, action))

    def __len__(self) -> int:
        return len(self.issues)
