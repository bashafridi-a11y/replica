"""One background worker that runs image jobs, one at a time, with progress."""
from __future__ import annotations

import queue
import secrets
import threading
import time
import uuid
from typing import Callable, Literal

from pydantic import BaseModel, Field

from . import safety
from .engine.base import AgeTransformer, Cancelled
from .imaging import load_upload
from .schemas import TransformRequest
from .storage import Storage, StorageError

State = Literal["queued", "running", "done", "cancelled", "failed"]
FINAL = ("done", "cancelled", "failed")

OOM = "Your Mac ran out of memory. Turn on low memory mode in Settings and try again."


class JobStatus(BaseModel):
    id: str
    session_id: str
    mode: str
    ages: list[int]
    state: State = "queued"
    progress: float = 0.0
    eta_seconds: float | None = None
    current_age: int | None = None
    done_results: list[str] = Field(default_factory=list)
    blocked: list[dict] = Field(default_factory=list)
    error: str | None = None


def plain_error(e: BaseException) -> str:
    if isinstance(e, MemoryError) or "out of memory" in str(e).lower():
        return OOM
    if isinstance(e, StorageError):
        return str(e)
    if isinstance(e, FileNotFoundError):
        return "The original photo for this session is missing. Upload it again."
    return f"Something went wrong while making the image ({type(e).__name__}: {e})."


class JobQueue:
    def __init__(self, engine_factory: Callable[[], AgeTransformer], storage: Storage | None,
                 checks_factory: Callable[[], safety.Checks]):
        self._engine_factory = engine_factory
        self.storage = storage
        self._checks_factory = checks_factory
        self._jobs: dict[str, JobStatus] = {}
        self._options: dict[str, dict] = {}
        self._cancel: set[str] = set()
        self._q: queue.Queue[str] = queue.Queue()
        self._lock = threading.Lock()
        self._idle = threading.Event()
        self._idle.set()
        threading.Thread(target=self._run, name="agemachine-jobs", daemon=True).start()

    # public
    def submit(self, session_id: str, mode: str, ages: list[int], options: dict) -> str:
        jid = uuid.uuid4().hex
        with self._lock:
            self._jobs[jid] = JobStatus(id=jid, session_id=session_id, mode=mode, ages=ages)
            self._options[jid] = dict(options)
            self._idle.clear()
        self._q.put(jid)
        return jid

    def status(self, job_id: str) -> JobStatus | None:
        with self._lock:
            st = self._jobs.get(job_id)
            return st.model_copy(deep=True) if st else None

    def cancel(self, job_id: str) -> None:
        with self._lock:
            if job_id in self._jobs and self._jobs[job_id].state not in FINAL:
                self._cancel.add(job_id)

    def cancel_all_and_wait(self, timeout: float = 10) -> bool:
        with self._lock:
            for jid, st in self._jobs.items():
                if st.state not in FINAL:
                    self._cancel.add(jid)
        return self._idle.wait(timeout)

    # worker
    def _set(self, jid: str, **kw) -> None:
        with self._lock:
            st = self._jobs[jid]
            for k, v in kw.items():
                setattr(st, k, v)

    def _run(self) -> None:
        while True:
            jid = self._q.get()
            try:
                self._run_job(jid)
            finally:
                with self._lock:
                    self._cancel.discard(jid)
                    if self._q.empty() and all(s.state in FINAL for s in self._jobs.values()):
                        self._idle.set()

    def _run_job(self, jid: str) -> None:
        is_cancelled = lambda: jid in self._cancel  # noqa: E731
        st = self.status(jid)
        if is_cancelled():
            self._set(jid, state="cancelled")
            return
        self._set(jid, state="running")
        opts = self._options.pop(jid, {})
        try:
            session = self.storage.get_session(st.session_id)
            if session is None:
                raise FileNotFoundError(st.session_id)
            original = load_upload(self.storage.original_path(session.id).read_bytes())
            engine = self._engine_factory()
            checks = self._checks_factory()
            n = len(st.ages)
            times: list[float] = []
            for i, age in enumerate(st.ages):
                t0 = time.monotonic()
                self._set(jid, current_age=age)
                seed = int(opts["seed"]) if "seed" in opts else secrets.randbelow(2**31)
                req = TransformRequest(current_age=session.current_age, target_age=age,
                                       gender=session.gender, shot_type=session.shot_type,
                                       seed=seed, options=opts)

                def progress(p: float, i=i) -> None:
                    self._set(jid, progress=round(min(1.0, (i + p) / n), 4))

                img = engine.transform(original, req, progress, is_cancelled)
                if is_cancelled():
                    raise Cancelled()
                verdict = safety.judge(img, None, checks.classifier, checks.estimator)
                if verdict.allowed:
                    rec = self.storage.add_result(session.id, img, {
                        "mode": st.mode, "target_age": age, "seed": seed,
                        "weight_step": opts.get("weight_step"),
                        "settings": {**opts, "engine": engine.name}})
                    with self._lock:
                        self._jobs[jid].done_results.append(rec.id)
                else:
                    with self._lock:
                        self._jobs[jid].blocked.append(
                            {"age": age, "code": verdict.code, "message": verdict.message})
                times.append(time.monotonic() - t0)
                remaining = n - i - 1
                self._set(jid, progress=round((i + 1) / n, 4),
                          eta_seconds=round(sum(times) / len(times) * remaining, 1))
            self._set(jid, state="done", progress=1.0, eta_seconds=0.0, current_age=None)
        except Cancelled:
            self._set(jid, state="cancelled", eta_seconds=None)
        except BaseException as e:  # noqa: BLE001 - every failure becomes a plain message
            self._set(jid, state="failed", error=plain_error(e), eta_seconds=None)
