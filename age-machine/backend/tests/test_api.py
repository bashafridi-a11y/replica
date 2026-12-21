import io
import threading
import time

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from agemachine import main
from agemachine.config import Settings
from agemachine.engine.base import Cancelled
from agemachine.engine.mock import MockEngine
from conftest import FakeDetector, FakeEstimator


def jpeg(size=(800, 800), exif=None):
    import numpy as np
    rng = np.random.default_rng(1)
    img = Image.fromarray(rng.integers(0, 255, (size[1], size[0], 3), dtype=np.uint8))
    buf = io.BytesIO()
    img.save(buf, "JPEG", **({"exif": exif} if exif else {}))
    return buf.getvalue()


def make(detector=None, estimator=None, engine=None, settings=None):
    app = main.create_app(settings=settings or Settings(), detector=detector or FakeDetector(),
                          estimator=estimator,
                          engine_factory=(lambda: engine) if engine else None)
    return TestClient(app, base_url="http://127.0.0.1:8765"), app


def upload(c, age=30, gender="man", data=None):
    return c.post("/api/photos", files={"file": ("me.jpg", data or jpeg(), "image/jpeg")},
                  data={"current_age": str(age), "gender": gender})


def wait_job(c, jid, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        st = c.get(f"/api/jobs/{jid}").json()
        if st["state"] in ("done", "failed", "cancelled"):
            return st
        time.sleep(0.02)
    raise AssertionError("job timeout")


def test_upload_ok_creates_session():
    c, app = make()
    r = upload(c)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["session"]["current_age"] == 30
    assert len(c.get("/api/sessions").json()) == 1


def test_upload_strips_exif():
    c, app = make()
    ex = Image.Exif()
    ex[0x8825] = {1: "N", 2: (51.0, 30.0, 0.0)}
    sid = upload(c, data=jpeg(exif=ex)).json()["session"]["id"]
    r = c.get(f"/api/sessions/{sid}/original.png")
    assert r.status_code == 200 and r.headers["content-type"] == "image/png"
    assert not Image.open(io.BytesIO(r.content)).getexif()


def test_upload_no_face_refused():
    c, app = make(detector=FakeDetector(faces=[], people=0))
    r = upload(c)
    assert r.status_code == 422
    assert "no_face" in [i["code"] for i in r.json()["check"]["issues"]]
    assert app.state.storage.list_sessions() == []


def test_upload_under_18_refused():
    c, app = make()
    r = upload(c, age=17)
    assert r.status_code == 422
    assert app.state.storage.list_sessions() == []


def test_upload_looks_under_18_refused():
    c, app = make(estimator=FakeEstimator([16.0, 20.0]))
    r = upload(c)
    assert r.status_code == 422
    assert "looks_under_18" in [i["code"] for i in r.json()["check"]["issues"]]


def test_upload_bad_age_values_422():
    c, _ = make()
    assert upload(c, age=101).status_code == 422
    assert upload(c, gender="robot").status_code == 422


def test_upload_garbage_plain_message():
    c, _ = make()
    r = upload(c, data=b"hello")
    assert r.status_code == 400
    assert "JPG, PNG, HEIC or WebP" in r.json()["message"]


def test_upload_too_big_413(monkeypatch):
    monkeypatch.setattr(main, "MAX_UPLOAD_BYTES", 1000)
    c, _ = make()
    r = upload(c)
    assert r.status_code == 413
    assert r.json()["message"] == "This file is too big (over 50 MB)."


def test_job_slider_end_to_end():
    c, app = make(engine=MockEngine(delay=0.0))
    sid = upload(c).json()["session"]["id"]
    r = c.post("/api/jobs", json={"session_id": sid, "mode": "slider", "target_age": 50,
                                  "options": {}})
    assert r.status_code == 200, r.text
    st = wait_job(c, r.json()["job_id"])
    assert st["state"] == "done" and len(st["done_results"]) == 1
    rid = st["done_results"][0]
    img = c.get(f"/api/sessions/{sid}/results/{rid}.png")
    assert img.status_code == 200 and img.headers["content-type"] == "image/png"
    sess = c.get(f"/api/sessions/{sid}").json()
    assert sess["results"][0]["target_age"] == 50


@pytest.mark.parametrize("age", [17, 61])
def test_target_out_of_range_422(age):
    c, _ = make(engine=MockEngine(delay=0.0))
    sid = upload(c).json()["session"]["id"]
    r = c.post("/api/jobs", json={"session_id": sid, "mode": "slider", "target_age": age,
                                  "options": {}})
    assert r.status_code == 422


def test_job_unknown_session_404():
    c, _ = make()
    r = c.post("/api/jobs", json={"session_id": "a" * 32, "mode": "slider", "target_age": 40,
                                  "options": {}})
    assert r.status_code == 404


def test_real_engine_needs_age_check_409():
    c, _ = make(settings=Settings(engine="sdxl_instantid"))
    sid = upload(c).json()["session"]["id"]
    r = c.post("/api/jobs", json={"session_id": sid, "mode": "slider", "target_age": 40,
                                  "options": {}})
    assert r.status_code == 409
    assert "age check isn't installed" in r.json()["message"]


@pytest.mark.parametrize("path", [
    "/api/sessions/..%2f..%2fetc/original.png",
    "/api/sessions/../../x/original.png",
    "/api/sessions/" + "z" * 32 + "/original.png",
])
def test_path_traversal_rejected(path):
    c, _ = make()
    r = c.get(path)
    assert r.headers.get("content-type") != "image/png"
    assert b"root:" not in r.content


@pytest.mark.parametrize("path", ["/..%2f..%2f..%2fetc%2fpasswd", "/%2e%2e/%2e%2e/etc/passwd",
                                  "/../../../../etc/passwd"])
def test_static_fallback_no_traversal(path):
    c, _ = make()
    assert b"root:" not in c.get(path).content


class SlowEngine(MockEngine):
    def __init__(self):
        super().__init__(delay=0.0)
        self.started = threading.Event()

    def transform(self, img, req, progress, cancelled):
        self.started.set()
        for _ in range(1000):
            if cancelled():
                raise Cancelled()
            time.sleep(0.01)
        return img


def test_delete_all_cancels_running_job():
    eng = SlowEngine()
    c, app = make(engine=eng)
    sid = upload(c).json()["session"]["id"]
    jid = c.post("/api/jobs", json={"session_id": sid, "mode": "slider", "target_age": 50,
                                    "options": {}}).json()["job_id"]
    assert eng.started.wait(5)
    r = c.post("/api/delete-all", json={"confirm": "DELETE"})
    assert r.status_code == 200 and r.json() == {"deleted": 1}
    assert c.get(f"/api/jobs/{jid}").json()["state"] == "cancelled"
    s = app.state.storage
    assert s.list_sessions() == []
    assert not any(p.is_file() for p in s.sessions_dir.rglob("*")) if s.sessions_dir.exists() else True


def test_delete_all_requires_confirm():
    c, app = make()
    upload(c)
    assert c.post("/api/delete-all", json={"confirm": "yes"}).status_code == 400
    assert len(app.state.storage.list_sessions()) == 1


def test_delete_session_and_result():
    c, app = make(engine=MockEngine(delay=0.0))
    sid = upload(c).json()["session"]["id"]
    st = wait_job(c, c.post("/api/jobs", json={"session_id": sid, "mode": "slider",
                                               "target_age": 50, "options": {}}).json()["job_id"])
    rid = st["done_results"][0]
    assert c.delete(f"/api/sessions/{sid}/results/{rid}").status_code == 204
    assert c.get(f"/api/sessions/{sid}").json()["results"] == []
    assert c.delete(f"/api/sessions/{sid}").status_code == 204
    assert c.get(f"/api/sessions/{sid}").status_code == 404


def test_status_test_mode_banner():
    c, _ = make()
    s = c.get("/api/status").json()
    assert s["test_mode"] is True and s["engine"] == "mock"
    assert s["banner"] == ("Test mode: the age and safety checks aren't installed yet. "
                           "Results are not real.")
    assert s["age_check_available"] is False


def test_settings_roundtrip(am_home):
    c, _ = make()
    cur = c.get("/api/settings").json()
    cur["low_memory"] = True
    assert c.put("/api/settings", json=cur).status_code == 200
    assert c.get("/api/settings").json()["low_memory"] is True


def test_foreign_host_header_rejected():
    c, _ = make()
    r = c.get("/api/sessions", headers={"Host": "evil.example:8765"})
    assert r.status_code == 400


def test_localhost_host_header_allowed():
    c, _ = make()
    assert c.get("/api/status", headers={"Host": "localhost:8765"}).status_code == 200


def test_cross_origin_write_rejected():
    c, app = make()
    upload(c)
    r = c.post("/api/delete-all", json={"confirm": "DELETE"},
               headers={"Origin": "http://evil.example"})
    assert r.status_code == 403
    assert len(app.state.storage.list_sessions()) == 1
    r = c.post("/api/photos", files={"file": ("me.jpg", jpeg(), "image/jpeg")},
               data={"current_age": "30", "gender": "man"}, headers={"Origin": "null"})
    assert r.status_code == 403


def test_same_origin_write_allowed():
    c, _ = make()
    r = c.post("/api/delete-all", json={"confirm": "DELETE"},
               headers={"Origin": "http://127.0.0.1:8765"})
    assert r.status_code == 200


def test_real_engine_refuses_session_without_age_check():
    from agemachine.schemas import PhotoCheck
    c, app = make(settings=Settings(engine="sdxl_instantid"), estimator=FakeEstimator())
    chk = PhotoCheck(shot_type="face", width=8, height=8, faces=1, people=1, blur_score=100,
                     yaw_deg=0, estimated_age=None, age_check_available=False, issues=[])
    sess = app.state.storage.create_session(Image.new("RGB", (8, 8)), 30, "man", chk)
    r = c.post("/api/jobs", json={"session_id": sess.id, "mode": "slider", "target_age": 40,
                                  "options": {}})
    assert r.status_code == 409
    assert "Upload it again" in r.json()["message"]


class StubbornEngine(MockEngine):
    """Ignores cancel for a while, like a long model step."""
    def __init__(self):
        super().__init__(delay=0.0)
        self.started = threading.Event()

    def transform(self, img, req, progress, cancelled):
        self.started.set()
        time.sleep(1.0)
        return img


def test_delete_all_refuses_when_job_wont_stop(monkeypatch):
    monkeypatch.setattr(main, "DELETE_WAIT_SECONDS", 0.2)
    eng = StubbornEngine()
    c, app = make(engine=eng)
    sid = upload(c).json()["session"]["id"]
    jid = c.post("/api/jobs", json={"session_id": sid, "mode": "slider", "target_age": 50,
                                    "options": {}}).json()["job_id"]
    assert eng.started.wait(5)
    r = c.post("/api/delete-all", json={"confirm": "DELETE"})
    assert r.status_code == 409
    assert "still" in r.json()["message"]
    assert len(app.state.storage.list_sessions()) == 1
    wait_job(c, jid)


def test_delete_all_includes_previous_storage_folders(tmp_path):
    c, app = make()
    upload(c)
    old_root = app.state.storage.root
    cur = c.get("/api/settings").json()
    cur["storage_dir"] = str(tmp_path / "new place")
    assert c.put("/api/settings", json=cur).status_code == 200
    upload(c)
    assert c.post("/api/delete-all", json={"confirm": "DELETE"}).json() == {"deleted": 2}
    from agemachine.storage import Storage
    assert Storage(old_root).list_sessions() == []
    assert not any(p.is_file() for p in (old_root / "sessions").rglob("*")) \
        if (old_root / "sessions").exists() else True
