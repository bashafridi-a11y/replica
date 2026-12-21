"""Age Machine web server: JSON API + the built web app, on 127.0.0.1 only."""
from __future__ import annotations

import logging
from pathlib import Path as FsPath
from typing import Annotated, Any, Callable, Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, File, Form, HTTPException, Path, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field

from . import age_gate, config, safety
from .config import Settings
from .engine import get_engine
from .engine.base import AgeTransformer
from .imaging import ImageLoadError, load_upload
from .jobs import JobQueue
from .photo_check import Detector, check_photo
from .schemas import Gender
from .storage import Storage, StorageError

log = logging.getLogger("agemachine")

HOST = "127.0.0.1"
PORT = 8765
MAX_UPLOAD_BYTES = 50 * 1024 * 1024
DELETE_WAIT_SECONDS = 30.0
LOCAL_HOSTS = ["127.0.0.1", "localhost"]
TEST_MODE_BANNER = ("Test mode: the age and safety checks aren't installed yet. "
                    "Results are not real.")
NOT_AGE_CHECKED = ("This photo was added before the age check was installed. "
                   "Upload it again so it can be checked.")
CROSS_SITE = "Age Machine blocked a request that came from another website."
AGE_CHECK_MISSING = ("The age check isn't installed yet. Run setup to install it "
                     "before generating real images.")

Id = Annotated[str, Path(pattern=r"^[0-9a-f]{32}$")]


class JobIn(BaseModel):
    session_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    mode: Literal["slider"]
    target_age: int = Field(ge=age_gate.MIN_AGE, le=age_gate.MAX_TARGET)
    options: dict[str, Any] = Field(default_factory=dict)


class DeleteAllIn(BaseModel):
    confirm: str


def create_app(settings: Settings | None = None, detector: Detector | None = None,
               estimator: age_gate.AgeEstimator | None = None,
               engine_factory: Callable[[], AgeTransformer] | None = None) -> FastAPI:
    app = FastAPI(title="Age Machine", docs_url=None, redoc_url=None, openapi_url=None)
    # Only answer to this computer's own names: stops other websites reaching the
    # app through DNS rebinding.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=LOCAL_HOSTS)

    @app.middleware("http")
    async def same_origin_writes(request: Request, call_next):
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            origin = request.headers.get("origin")
            if origin is not None and urlsplit(origin).hostname not in LOCAL_HOSTS:
                return JSONResponse({"message": CROSS_SITE}, status_code=403)
            if request.headers.get("sec-fetch-site") == "cross-site":
                return JSONResponse({"message": CROSS_SITE}, status_code=403)
        return await call_next(request)

    st = app.state
    st.settings = settings or config.load_settings()
    st.storage = Storage(config.storage_root(st.settings))
    st.estimator = estimator
    st._detector = detector
    st._engine: AgeTransformer | None = None

    def get_detector() -> Detector:
        if st._detector is None:
            from .photo_check import MediaPipeDetector
            st._detector = MediaPipeDetector()
        return st._detector

    def current_engine() -> AgeTransformer:
        if engine_factory is not None:
            return engine_factory()
        if st._engine is None or st._engine.name != st.settings.engine:
            if st._engine is not None:
                st._engine.unload()
            st._engine = get_engine(st.settings.engine)
            st._engine.load(st.settings)
        return st._engine

    def checks() -> safety.Checks:
        eng = current_engine()
        if getattr(eng, "is_mock", False):
            return safety.mock_checks()
        return safety.Checks(classifier=None, estimator=st.estimator)  # phase 2 adds NSFW

    st.jobs = JobQueue(current_engine, st.storage, checks)

    def test_mode() -> bool:
        return st.settings.engine == "mock" if engine_factory is None else \
            getattr(engine_factory(), "is_mock", False)

    # errors -> plain messages
    @app.exception_handler(StorageError)
    async def _storage_err(_: Request, e: StorageError):
        return JSONResponse({"message": str(e)}, status_code=507)

    @app.exception_handler(ImageLoadError)
    async def _img_err(_: Request, e: ImageLoadError):
        return JSONResponse({"message": str(e)}, status_code=400)

    @app.exception_handler(HTTPException)
    async def _http_err(_: Request, e: HTTPException):
        return JSONResponse({"message": e.detail} if isinstance(e.detail, str) else e.detail,
                            status_code=e.status_code)

    # photos
    @app.post("/api/photos", status_code=201)
    async def upload_photo(file: Annotated[UploadFile, File()],
                           current_age: Annotated[int, Form(ge=1, le=age_gate.MAX_CURRENT)],
                           gender: Annotated[Gender, Form()]):
        data = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, "This file is too big (over 50 MB).")
        img = load_upload(data)
        check = check_photo(img, get_detector(), st.estimator, current_age)
        if check.blocked:
            return JSONResponse({"check": check.model_dump()}, status_code=422)
        rec = st.storage.create_session(img, current_age, gender, check)
        return {"session": rec.model_dump(), "check": check.model_dump()}

    # sessions
    @app.get("/api/sessions")
    def list_sessions():
        out = []
        for s in st.storage.list_sessions():
            d = s.model_dump()
            d["result_count"] = len(st.storage.list_results(s.id))
            out.append(d)
        return out

    def _session_or_404(sid: str):
        s = st.storage.get_session(sid)
        if s is None:
            raise HTTPException(404, "That session doesn't exist any more.")
        return s

    @app.get("/api/sessions/{sid}")
    def get_session(sid: Id):
        s = _session_or_404(sid)
        return {**s.model_dump(), "results": [r.model_dump() for r in st.storage.list_results(sid)]}

    @app.delete("/api/sessions/{sid}", status_code=204)
    def delete_session(sid: Id):
        _session_or_404(sid)
        st.storage.delete_session(sid)
        return Response(status_code=204)

    @app.delete("/api/sessions/{sid}/results/{rid}", status_code=204)
    def delete_result(sid: Id, rid: Id):
        st.storage.delete_result(sid, rid)
        return Response(status_code=204)

    @app.get("/api/sessions/{sid}/original.png")
    def original_png(sid: Id):
        p = st.storage.original_path(sid)
        if not p.is_file():
            raise HTTPException(404, "Photo not found.")
        return FileResponse(p, media_type="image/png", headers={"Cache-Control": "no-store"})

    @app.get("/api/sessions/{sid}/results/{rid}.png")
    def result_png(sid: Id, rid: Id):
        p = st.storage.result_path(sid, rid)
        if not p.is_file():
            raise HTTPException(404, "Result not found.")
        return FileResponse(p, media_type="image/png", headers={"Cache-Control": "no-store"})

    # jobs
    @app.post("/api/jobs")
    def create_job(body: JobIn):
        session = _session_or_404(body.session_id)
        if not test_mode():
            if st.estimator is None:
                raise HTTPException(409, AGE_CHECK_MISSING)
            if not session.check.age_check_available:
                raise HTTPException(409, NOT_AGE_CHECKED)
        jid = st.jobs.submit(body.session_id, body.mode, [body.target_age], body.options)
        return {"job_id": jid}

    @app.get("/api/jobs/{jid}")
    def job_status(jid: Id):
        s = st.jobs.status(jid)
        if s is None:
            raise HTTPException(404, "Job not found.")
        return s.model_dump()

    @app.post("/api/jobs/{jid}/cancel", status_code=204)
    def cancel_job(jid: Id):
        st.jobs.cancel(jid)
        return Response(status_code=204)

    # settings / status
    @app.get("/api/settings")
    def get_settings():
        return st.settings.model_dump()

    @app.put("/api/settings")
    def put_settings(body: Settings):
        if body.engine != "mock":
            raise HTTPException(400, "Only the test engine is available until phase 2.")
        previous = list(st.settings.previous_storage_dirs)
        if body.storage_dir != st.settings.storage_dir:
            old = str(st.storage.root)
            if old not in previous:
                previous.append(old)
            st.storage = Storage(config.storage_root(body))
            st.jobs.storage = st.storage
        body.previous_storage_dirs = [d for d in previous if d != str(st.storage.root)]
        st.settings = body
        config.save_settings(body)
        return body.model_dump()

    @app.get("/api/status")
    def status():
        tm = test_mode()
        return {"engine": st.settings.engine, "test_mode": tm,
                "banner": TEST_MODE_BANNER if tm else None,
                "age_check_available": st.estimator is not None,
                "storage_dir": str(st.storage.root)}

    @app.post("/api/delete-all")
    def delete_all(body: DeleteAllIn):
        if body.confirm != "DELETE":
            raise HTTPException(400, "Type DELETE to confirm.")
        if not st.jobs.cancel_all_and_wait(timeout=DELETE_WAIT_SECONDS):
            raise HTTPException(409, "A picture is still being made and couldn't be stopped "
                                     "yet. Nothing was deleted. Try again in a moment.")
        deleted = st.storage.delete_all()
        for d in st.settings.previous_storage_dirs:
            if (FsPath(d) / "agemachine.db").is_file():
                deleted += Storage(FsPath(d)).delete_all()
        st.settings.previous_storage_dirs = []
        config.save_settings(st.settings)
        return {"deleted": deleted}

    # web app
    dist = config.FRONTEND_DIST

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "Not found.")
        f = (dist / path).resolve()
        if path and f.is_file() and dist.resolve() in f.parents:
            return FileResponse(f)
        index = dist / "index.html"
        if index.is_file():
            return FileResponse(index, headers={"Cache-Control": "no-store"})
        return JSONResponse({"message": "The web app isn't built. Run ./setup.sh."}, 503)

    return app


def port_in_use(port: int, host: str = HOST) -> bool:
    import socket
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind((host, port))
        except OSError:
            return True
    return False


def run() -> None:
    from . import offline
    offline.install(strict=True)
    import uvicorn
    logging.basicConfig(level=logging.INFO)
    if port_in_use(PORT):
        print(f"Age Machine already seems to be running. Open http://{HOST}:{PORT} "
              "in your browser, or close the other copy first.")
        raise SystemExit(1)
    print(f"Age Machine is running at http://{HOST}:{PORT}  (press Ctrl+C to stop)")
    uvicorn.run(create_app(), host=HOST, port=PORT, log_level="warning")


if __name__ == "__main__":
    run()
