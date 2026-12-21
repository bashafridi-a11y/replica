import pytest

from agemachine import age_gate


def codes(issues):
    return {i.code: i.blocking for i in issues}


def test_entered_under_18_blocks():
    assert codes(age_gate.evaluate(17, [30.0])) == {"under_18_entered": True}
    assert codes(age_gate.evaluate(18, [30.0])) == {}


def test_any_estimate_under_18_blocks():
    c = codes(age_gate.evaluate(30, [25.0, 17.5]))
    assert c == {"looks_under_18": True}


def test_looks_under_18_message_says_no_override():
    msg = age_gate.evaluate(30, [16.0])[0].message
    assert "no override" in msg


def test_missing_estimator_warns_not_blocks():
    # Ruling (pre-flight): missing age check is a warning at upload; real
    # engines refuse to run without it (enforced in the API).
    c = codes(age_gate.evaluate(30, None))
    assert c == {"age_check_missing": False}


def test_timeline_skips_near_current():
    assert age_gate.timeline_ages(30) == [18, 20, 25, 35, 40, 50, 60]
    assert age_gate.timeline_ages(19) == [25, 30, 35, 40, 50, 60]
    assert age_gate.timeline_ages(60) == [18, 20, 25, 30, 35, 40, 50]


@pytest.mark.parametrize("bad", [17, 61, -1, 0])
def test_validate_target_bounds(bad):
    with pytest.raises(ValueError):
        age_gate.validate_target(bad)


@pytest.mark.parametrize("ok", [18, 60, 35])
def test_validate_target_ok(ok):
    age_gate.validate_target(ok)
