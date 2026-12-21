import pytest


@pytest.fixture(autouse=True)
def am_home(tmp_path, monkeypatch):
    home = tmp_path / "home"
    monkeypatch.setenv("AGEMACHINE_HOME", str(home))
    return home


from pathlib import Path  # noqa: E402

from agemachine.schemas import Detection, FaceBox  # noqa: E402

DATA = Path(__file__).parent / "data"


class FakeDetector:
    """Returns a fixed detection; default: one frontal face filling ~40% height."""

    def __init__(self, faces=None, people=1, pose_visible=None, face_frac=0.4):
        self._faces = faces
        self.people = people
        self.pose_visible = pose_visible or set()
        self.face_frac = face_frac

    def detect(self, img):
        faces = self._faces
        if faces is None:
            w, h = img.size
            fh = h * self.face_frac
            faces = [FaceBox(x=w * 0.3, y=h * 0.2, w=fh, h=fh, score=0.9, yaw_deg=0.0)]
        return Detection(faces=faces, people=self.people, pose_visible=self.pose_visible)


class FakeEstimator:
    def __init__(self, ages=(30.0, 31.0)):
        self.ages = list(ages)

    def estimate(self, img, face):
        return list(self.ages)
