import threading
import time

import pytest
from PIL import Image

from agemachine import safety
from agemachine.engine.base import Cancelled
from agemachine.engine.mock import MockEngine
from agemachine.jobs import JobQueue
from agemachine.schemas import PhotoCheck
from agemachine.storage import Storage


def wait(q, jid, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        st = q.status(jid)
        if st.state in ("done", "failed", "cancelled"):
            return st
        time.sleep(0.02)
    raise AssertionError("job did not finish")


@pytest.fixture
def store(tmp_path):
    return Storage(tmp_path / "s")


@pytest.fixture
def session(store):
    chk = PhotoCheck(shot_type="face", width=64, height=64, faces=1, people=1, blur_score=100,
                     yaw_deg=0, estimated_age=30, age_check_available=True, issues=[])
    return store.create_session(Image.new("RGB", (64, 64), "white"), 30, "man", chk)


def make_q(store, engine=None, checks=None):
    return JobQueue(lambda: engine or MockEngine(delay=0.0), store,
                    lambda: checks or safety.mock_checks())


def test_job_runs_and_saves(store, session):
    q = make_q(store)
    st = wait(q, q.submit(session.id, "slider", [50, 60], {}))
    assert st.state == "done" and st.progress == 1.0
    assert len(st.done_results) == 2
    res = store.list_results(session.id)
    assert sorted(r.target_age for r in res) == [50, 60]
    assert all(0 <= r.seed < 2**31 for r in res)


def test_fixed_seed_used(store, session):
    q = make_q(store)
    wait(q, q.submit(session.id, "slider", [50], {"seed": 1234}))
    assert store.list_results(session.id)[0].seed == 1234


class BlockAt40:
    def __init__(self):
        self.calls = 0

    def nsfw_score(self, img):
        self.calls += 1
        return 0.99 if self.calls == 2 else 0.0


def test_blocked_result_not_saved(store, session):
    checks = safety.Checks(BlockAt40(), safety.mock_checks().estimator)
    q = make_q(store, checks=checks)
    st = wait(q, q.submit(session.id, "slider", [30, 40], {}))
    assert st.state == "done"
    assert [r.target_age for r in store.list_results(session.id)] == [30]
    assert st.blocked[0]["age"] == 40 and st.blocked[0]["code"] == "nsfw"
    assert "new seed" in st.blocked[0]["message"]


class SlowEngine(MockEngine):
    def __init__(self):
        super().__init__(delay=0.0)
        self.started = threading.Event()

    def transform(self, img, req, progress, cancelled):
        self.started.set()
        for _ in range(500):
            if cancelled():
                raise Cancelled()
            time.sleep(0.01)
        return img


def test_cancel_mid_job(store, session):
    eng = SlowEngine()
    q = make_q(store, engine=eng)
    jid = q.submit(session.id, "slider", [50], {})
    assert eng.started.wait(5)
    q.cancel(jid)
    assert wait(q, jid).state == "cancelled"
    assert store.list_results(session.id) == []


def test_cancel_all_and_wait(store, session):
    eng = SlowEngine()
    q = make_q(store, engine=eng)
    a = q.submit(session.id, "slider", [50], {})
    b = q.submit(session.id, "slider", [60], {})
    assert eng.started.wait(5)
    q.cancel_all_and_wait(timeout=5)
    assert q.status(a).state == "cancelled" and q.status(b).state == "cancelled"


class OOMEngine(MockEngine):
    def transform(self, *a, **k):
        raise MemoryError()


def test_failure_plain_message(store, session):
    q = make_q(store, engine=OOMEngine())
    st = wait(q, q.submit(session.id, "slider", [50], {}))
    assert st.state == "failed"
    assert st.error == ("Your Mac ran out of memory. Turn on low memory mode in Settings "
                        "and try again.")


def test_eta_reported(store, session):
    q = make_q(store, engine=MockEngine(delay=0.05))
    jid = q.submit(session.id, "slider", [30, 40, 50], {})
    seen_eta = False
    end = time.time() + 10
    while time.time() < end and q.status(jid).state not in ("done", "failed"):
        if q.status(jid).eta_seconds is not None:
            seen_eta = True
        time.sleep(0.01)
    assert seen_eta


def test_unknown_job_status():
    q = JobQueue(lambda: MockEngine(), None, safety.mock_checks)
    assert q.status("nope") is None
