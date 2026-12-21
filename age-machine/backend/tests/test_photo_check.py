import numpy as np
import pytest
from PIL import Image, ImageFilter

from agemachine import photo_check as pc
from agemachine.schemas import Detection, FaceBox
from conftest import DATA, FakeDetector, FakeEstimator


def textured(size=(800, 800), seed=0):
    rng = np.random.default_rng(seed)
    return Image.fromarray(rng.integers(0, 255, (size[1], size[0], 3), dtype=np.uint8))


def codes(check):
    return {i.code: i.blocking for i in check.issues}


def test_clean_photo_has_no_issues():
    c = pc.check_photo(textured(), FakeDetector(), FakeEstimator(), 30)
    assert codes(c) == {}
    assert c.faces == 1 and c.people == 1 and c.shot_type == "face"
    assert c.estimated_age == pytest.approx(30.5)
    assert c.age_check_available


def test_check_small_image_warns():
    c = pc.check_photo(textured((400, 300)), FakeDetector(), FakeEstimator(), 30)
    assert codes(c)["small"] is False


def test_small_face_warns():
    c = pc.check_photo(textured((1200, 1200)), FakeDetector(face_frac=0.08), FakeEstimator(), 30)
    assert codes(c)["small"] is False


def test_blurry_warns():
    sharp = textured()
    blurred = sharp.filter(ImageFilter.GaussianBlur(8))
    assert pc.blur_score(blurred) < pc.blur_score(sharp)
    c = pc.check_photo(blurred, FakeDetector(), FakeEstimator(), 30)
    assert codes(c)["blurry"] is False


def test_many_people_warns():
    c = pc.check_photo(textured(), FakeDetector(people=2), FakeEstimator(), 30)
    assert codes(c)["many_people"] is False
    assert "largest face" in next(i.message for i in c.issues if i.code == "many_people")


def test_turned_warns():
    face = FaceBox(x=100, y=100, w=300, h=300, yaw_deg=50.0)
    c = pc.check_photo(textured(), FakeDetector(faces=[face]), FakeEstimator(), 30)
    assert codes(c)["turned"] is False


def test_no_face_blocks():
    c = pc.check_photo(textured(), FakeDetector(faces=[], people=0), FakeEstimator(), 30)
    assert codes(c)["no_face"] is True
    assert c.blocked


def test_under_18_estimate_blocks_via_age_gate():
    c = pc.check_photo(textured(), FakeDetector(), FakeEstimator([16.0, 22.0]), 30)
    assert codes(c)["looks_under_18"] is True


def test_no_estimator_warns():
    c = pc.check_photo(textured(), FakeDetector(), None, 30)
    assert codes(c) == {"age_check_missing": False}
    assert not c.age_check_available and c.estimated_age is None


@pytest.mark.parametrize("visible,frac,expected", [
    ({"shoulders", "hips", "knees"}, 0.1, "full_body"),
    ({"shoulders", "ankles"}, 0.1, "full_body"),
    ({"shoulders"}, 0.2, "half_body"),
    ({"shoulders"}, 0.5, "face"),
    (set(), 0.2, "face"),
])
def test_classify_shot(visible, frac, expected):
    det = Detection(faces=[FaceBox(x=0, y=0, w=100 * frac, h=1000 * frac)],
                    people=1, pose_visible=visible)
    assert pc.classify_shot(det, 1000) == expected


@pytest.mark.mediapipe
def test_mediapipe_detects_real_face():
    img = Image.open(DATA / "astronaut.png").convert("RGB")
    det = pc.MediaPipeDetector().detect(img)
    assert len(det.faces) == 1
    assert abs(det.faces[0].yaw_deg) < 30
    assert "shoulders" in det.pose_visible
    assert pc.classify_shot(det, img.height) == "half_body"


@pytest.mark.mediapipe
def test_mediapipe_no_face_in_noise():
    det = pc.MediaPipeDetector().detect(textured((512, 512)))
    assert det.faces == []
