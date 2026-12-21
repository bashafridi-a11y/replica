import pytest
from PIL import Image

from agemachine.engine import get_engine
from agemachine.engine.base import Cancelled
from agemachine.schemas import TransformRequest


def req(target=50):
    return TransformRequest(current_age=30, target_age=target, gender="man",
                            shot_type="face", seed=1)


def test_mock_same_size():
    e = get_engine("mock")
    out = e.transform(Image.new("RGB", (333, 211), "red"), req(), lambda p: None, lambda: False)
    assert out.size == (333, 211) and out.mode == "RGB"


def test_mock_changes_pixels_by_direction():
    e = get_engine("mock")
    src = Image.new("RGB", (100, 100), (200, 100, 50))
    older = e.transform(src, req(60), lambda p: None, lambda: False).getpixel((50, 50))
    younger = e.transform(src, req(18), lambda p: None, lambda: False).getpixel((50, 50))
    assert older != (200, 100, 50) and younger != (200, 100, 50) and older != younger


def test_mock_progress_monotonic():
    seen = []
    get_engine("mock").transform(Image.new("RGB", (64, 64)), req(), seen.append, lambda: False)
    assert seen == sorted(seen) and seen[-1] == 1.0 and len(seen) >= 5


def test_mock_cancel_raises():
    with pytest.raises(Cancelled):
        get_engine("mock").transform(Image.new("RGB", (64, 64)), req(), lambda p: None,
                                     lambda: True)


def test_unknown_engine():
    with pytest.raises(ValueError):
        get_engine("nope")
