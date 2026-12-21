"""Adults only: the rules for entered ages, estimated ages and target ages."""
from __future__ import annotations

from typing import Protocol

from PIL import Image

from .schemas import CheckIssue, FaceBox

MIN_AGE = 18
MAX_TARGET = 60
MAX_CURRENT = 100
TIMELINE = [18, 20, 25, 30, 35, 40, 50, 60]


class AgeEstimator(Protocol):
    def estimate(self, img: Image.Image, face: FaceBox | None) -> list[float]:
        """One age estimate per underlying model."""


def evaluate(current_age: int, estimates: list[float] | None) -> list[CheckIssue]:
    issues: list[CheckIssue] = []
    if current_age < MIN_AGE:
        issues.append(CheckIssue(
            code="under_18_entered", blocking=True,
            message="Age Machine only works with adults. You entered an age under 18."))
    if estimates is None:
        issues.append(CheckIssue(
            code="age_check_missing", blocking=False,
            message="The age check isn't installed yet. Run setup to install it "
                    "before generating real images."))
    elif not estimates or any(a < MIN_AGE for a in estimates):
        issues.append(CheckIssue(
            code="looks_under_18", blocking=True,
            message="The person in this photo may be under 18, so Age Machine can't "
                    "use it. Adults who look young can be refused too; there's no "
                    "override."))
    return issues


def timeline_ages(current_age: int) -> list[int]:
    return [a for a in TIMELINE if abs(a - current_age) > 2]


def validate_target(age: int) -> None:
    if not MIN_AGE <= age <= MAX_TARGET:
        raise ValueError(f"Pick a target age from {MIN_AGE} to {MAX_TARGET}.")
