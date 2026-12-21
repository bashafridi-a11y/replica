"""Decides whether a generated image may be shown and saved.

Always on. A missing classifier or age estimator means "blocked", never
"allowed".
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from PIL import Image

from .age_gate import MIN_AGE, AgeEstimator
from .schemas import FaceBox

# Starting value; tuned in phase 2 against clothed samples
# (short sleeves, shorts and gym wear must pass).
NSFW_THRESHOLD = 0.85


class SafetyClassifier(Protocol):
    def nsfw_score(self, img: Image.Image) -> float: ...


@dataclass(frozen=True)
class Verdict:
    allowed: bool
    code: str | None = None
    message: str | None = None


@dataclass(frozen=True)
class Checks:
    classifier: SafetyClassifier | None
    estimator: AgeEstimator | None
    is_mock: bool = False


def judge(img: Image.Image, face: FaceBox | None,
          classifier: SafetyClassifier | None,
          estimator: AgeEstimator | None) -> Verdict:
    if classifier is None or estimator is None:
        return Verdict(False, "checks_missing",
                       "This result was blocked because the safety checks aren't "
                       "installed. Run setup, then try again.")
    if classifier.nsfw_score(img) >= NSFW_THRESHOLD:
        return Verdict(False, "nsfw",
                       "This result was blocked because it may show nudity or revealing "
                       "clothing. It wasn't saved. Try again with a new seed.")
    ages = estimator.estimate(img, face)
    if not ages or any(a < MIN_AGE for a in ages):
        return Verdict(False, "looks_under_18_result",
                       "This result was blocked because the person may look under 18. "
                       "It wasn't saved. Try again with a new seed.")
    return Verdict(True)


class _MockClassifier:
    def nsfw_score(self, img: Image.Image) -> float:
        return 0.0


class _MockEstimator:
    def estimate(self, img: Image.Image, face: FaceBox | None) -> list[float]:
        return [float(MIN_AGE + 12)]


def mock_checks() -> Checks:
    """Only for the mock engine (test mode): its tinted copies are not real images."""
    return Checks(_MockClassifier(), _MockEstimator(), is_mock=True)
