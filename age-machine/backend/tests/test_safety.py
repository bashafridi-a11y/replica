from PIL import Image

from agemachine import safety


class Clf:
    def __init__(self, s): self.s = s
    def nsfw_score(self, img): return self.s


class Est:
    def __init__(self, ages): self.ages = ages
    def estimate(self, img, face): return self.ages


IMG = Image.new("RGB", (32, 32))


def test_judge_nsfw_blocks():
    v = safety.judge(IMG, None, Clf(0.9), Est([30.0]))
    assert not v.allowed and v.code == "nsfw"
    assert "wasn't saved" in v.message and "new seed" in v.message


def test_judge_threshold_edge():
    assert not safety.judge(IMG, None, Clf(safety.NSFW_THRESHOLD), Est([30.0])).allowed
    assert safety.judge(IMG, None, Clf(safety.NSFW_THRESHOLD - 0.01), Est([30.0])).allowed


def test_judge_under_18_result_blocks():
    v = safety.judge(IMG, None, Clf(0.0), Est([30.0, 16.0]))
    assert not v.allowed and v.code == "looks_under_18_result"


def test_judge_clean_allows():
    v = safety.judge(IMG, None, Clf(0.1), Est([30.0]))
    assert v.allowed and v.code is None


def test_judge_missing_classifier_blocks():
    assert safety.judge(IMG, None, None, Est([30.0])).code == "checks_missing"
    assert safety.judge(IMG, None, Clf(0.0), None).code == "checks_missing"


def test_judge_no_estimates_blocks():
    assert not safety.judge(IMG, None, Clf(0.0), Est([])).allowed


def test_mock_checks_allow():
    c = safety.mock_checks()
    assert safety.judge(IMG, None, c.classifier, c.estimator).allowed
