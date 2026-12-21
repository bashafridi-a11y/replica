# Age Machine — Phase 1 Implementation Plan (skeleton, upload, photo check, gallery storage)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A runnable local app where the user uploads a photo and gets a photo check, then makes one "age slider" result with the **mock** engine. The result is saved, browsed in the Gallery, and deleted (including Delete all), all on 127.0.0.1 with a network guard.

**Architecture:** Python FastAPI backend in `age-machine/backend/agemachine/` serves a JSON API plus the built React frontend from `age-machine/frontend/dist`. Image work sits behind small protocols (`Detector`, `AgeEstimator`, `SafetyClassifier`, `AgeTransformer`), each with a real implementation and a fake for tests. Phase 1 ships real MediaPipe detection, the mock engine, and the safety *decision* logic. The real age estimator, NSFW classifier and SDXL engine arrive in phase 2. Until then generation runs only with the mock engine, and the app says the age check is not installed.

**Tech Stack:** Python 3.11 (via `uv`), FastAPI, uvicorn, Pillow, pillow-heif, OpenCV (headless), MediaPipe (legacy `solutions` API, models bundled in the wheel), NumPy, pydantic v2, SQLite (stdlib), pytest, httpx. React 18 + Vite + TypeScript + Tailwind, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-age-machine-design.md`

## Global Constraints

- Server binds to `127.0.0.1` only, port `8765`.
- `agemachine/offline.py` is imported first by every entry point. It sets `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`, `HF_DATASETS_OFFLINE=1`, `HF_HUB_DISABLE_TELEMETRY=1`, `DO_NOT_TRACK=1`, and installs the socket guard.
- No CDN, web font or remote asset. System font stack, icons as inline SVG.
- Storage root defaults to `~/AgeMachine/`, overridable by setting and by env `AGEMACHINE_HOME` (used by tests).
- EXIF/GPS/XMP are stripped before anything is written to disk.
- Ages: entered current age must be an integer 18–100. Target age must be an integer 18–60. Values outside these are rejected with HTTP 422, never clamped in the API.
- Upload reminder copy, verbatim: "Use photos of yourself, or of people who agreed."
- All user-facing errors are plain sentences. No stack traces in the UI.
- All versions pinned exactly in `requirements.txt` and `package.json`.
- Tests never load real ML models, except the MediaPipe detector test, which is marked `@pytest.mark.mediapipe`.
- Commit messages end with the session's Co-Authored-By / Claude-Session trailer lines.

## Review Focus

1. A phone photo with EXIF rotation must show upright after stripping. Test: `test_load_applies_orientation_then_strips` (Task 2).
2. A 48 MP photo or a 300 px photo: big ones are downscaled to ≤ 4096 px on import (no memory blow-up), small ones are flagged with a warning. Tests: `test_import_caps_long_side`, `test_check_small_image_warns` (Tasks 2, 4).
3. RGBA PNG, CMYK JPEG and 16-bit PNG imports become 8-bit RGB without error. Test: `test_load_converts_modes` (Task 2).
4. A photo with no face is refused with "We couldn't find a face…" and not stored. Test: `test_upload_no_face_refused` (Task 7).
5. Delete all while a job is running cancels the job first and leaves no files or rows behind. Test: `test_delete_all_cancels_running_job` (Task 7).

---

## File map

```
age-machine/
  .gitignore                 models/, .venv/, frontend/node_modules/, __pycache__
  pyproject.toml             pytest config (markers: mediapipe)
  requirements.txt           pinned runtime deps
  requirements-dev.txt       pytest, httpx
  run.sh / run.bat           start app
  setup.sh / setup.bat       phase 1: uv + venv + deps (no models yet)
  README.md
  backend/agemachine/
    __init__.py
    offline.py               env + socket guard
    config.py                Settings load/save
    schemas.py               pydantic models shared by API + modules
    imaging.py               load/strip/convert/resize
    storage.py               SQLite + file layout
    photo_check.py           metrics + Detector protocol + MediaPipe detector
    age_gate.py              rules + AgeEstimator protocol
    safety.py                decision logic + SafetyClassifier protocol
    engine/__init__.py       get_engine(name)
    engine/base.py           AgeTransformer protocol
    engine/mock.py           MockEngine
    jobs.py                  JobQueue
    main.py                  FastAPI app factory + routes
  backend/tests/
    conftest.py              tmp AGEMACHINE_HOME, fake detector/estimator, test images
    test_offline.py test_imaging.py test_storage.py test_photo_check.py
    test_age_gate.py test_safety.py test_mock_engine.py test_jobs.py test_api.py
  frontend/                  Vite app; dist/ committed
    e2e/smoke.spec.ts
```

---

### Task 1: Project scaffold and offline guard

**Files:**
- Create: `age-machine/.gitignore`, `pyproject.toml`, `requirements.txt`, `requirements-dev.txt`, `backend/agemachine/__init__.py`, `backend/agemachine/offline.py`, `backend/agemachine/config.py`
- Test: `backend/tests/test_offline.py`, `backend/tests/conftest.py`

**Interfaces:**
- Produces:
  - `offline.install(strict: bool = True) -> None`. Idempotent. Sets the env vars and patches `socket.socket.connect` / `connect_ex` and `socket.create_connection`. Loopback (`127.0.0.0/8`, `::1`, `localhost`) and AF_UNIX are allowed. Anything else raises `OfflineViolation(host)` when strict, or logs a warning when not.
  - `offline.OfflineViolation(Exception)`.
  - `config.home() -> Path`: `AGEMACHINE_HOME` env or `~/AgeMachine`. Created if missing.
  - `config.Settings` (pydantic) with fields `storage_dir: str | None = None`, `engine: Literal["mock","sdxl_instantid"] = "mock"`, `low_memory: bool = False`, `quality: Literal["fast","balanced","best"] = "balanced"`, `face_restore: bool = True`.
  - `config.load_settings() -> Settings` and `config.save_settings(s: Settings) -> None`, which write `home()/settings.json`.

- [ ] **Step 1: Set up the environment.** Install `uv` if absent, `uv venv -p 3.11 age-machine/.venv`, and install requirements.txt + requirements-dev.txt with pins resolved to the current latest versions that support 3.11. Run `python -c "import mediapipe, cv2, pillow_heif, fastapi"`. Expected: no error.
- [ ] **Step 2: Write the failing tests:**
  - `test_env_vars_set`: after `install()`, `os.environ["HF_HUB_OFFLINE"] == "1"`, and the same for the other four vars.
  - `test_blocks_external`: `socket.create_connection(("93.184.216.34", 80), timeout=1)` raises `OfflineViolation`.
  - `test_allows_loopback`: connecting to a listening socket on `127.0.0.1` succeeds.
  - `test_install_idempotent`: calling it twice is fine and the patch is applied once.
  - `test_settings_roundtrip`: with `AGEMACHINE_HOME=tmp`, save then load gives an equal Settings.
- [ ] **Step 3: Run** `cd age-machine && .venv/bin/pytest backend/tests/test_offline.py -v`. Expected: FAIL (import error).
- [ ] **Step 4: Implement** `offline.py` and `config.py`. Write `conftest.py` with an autouse fixture that sets `AGEMACHINE_HOME` to `tmp_path`.
- [ ] **Step 5: Run** the tests again. Expected: 5 passed.
- [ ] **Step 6: Commit** with `git commit -m "age-machine: scaffold, offline guard, settings"`.

### Task 2: Imaging (load, EXIF strip, convert, resize)

**Files:** Create `backend/agemachine/imaging.py`. Test: `backend/tests/test_imaging.py`.

**Interfaces:**
- Produces:
  - `MAX_IMPORT_SIDE = 4096`
  - `class ImageLoadError(Exception)`, with a plain message such as "This file isn't a photo we can open (JPG, PNG, HEIC or WebP)."
  - `load_upload(data: bytes) -> PIL.Image.Image`. Registers the HEIF opener, applies `ImageOps.exif_transpose`, converts any mode to 8-bit RGB (alpha flattened on white), downsizes so the long side is ≤ `MAX_IMPORT_SIDE`, and returns an image with **no** `info["exif"]`, `icc_profile` kept, and no XMP.
  - `save_png(img, path: Path) -> None`. Writes with no metadata except ICC.
  - `fit_for_model(img, long_side: int) -> tuple[Image, tuple[int,int]]`. Scales so the long side equals `long_side`, rounds both sides down to multiples of 8, and returns the image plus the original size.
  - `restore_size(img, size: tuple[int,int]) -> Image`. LANCZOS resize to an exact size.

- [ ] **Step 1: Write the failing tests:**
  - `test_load_applies_orientation_then_strips`: a 200×100 JPEG with EXIF Orientation=6 plus GPS loads as 100×200, `"exif" not in img.info`, and `save_png` → reopen → `getexif()` is empty.
  - `test_load_converts_modes`: RGBA, CMYK, `I;16` and P inputs all give `mode == "RGB"`.
  - `test_import_caps_long_side`: a 6000×3000 input gives 4096×2048.
  - `test_load_heic`: a HEIC encoded via pillow-heif in the test loads as RGB.
  - `test_load_garbage_raises`: `b"not an image"` raises `ImageLoadError`.
  - `test_fit_for_model_multiple_of_8`: 1000×750 at 1024 gives size (1024,768) and returns (1000,750).
  - `test_restore_size_exact`.
- [ ] **Step 2: Run** `pytest backend/tests/test_imaging.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement** `imaging.py`. Build the output from pixel data only, e.g. `Image.new` + `paste` or `img.copy()` with `info` cleared, so no metadata survives.
- [ ] **Step 4: Run** the tests. Expected: all passed.
- [ ] **Step 5: Commit** with `git commit -m "age-machine: imaging with EXIF strip"`.

### Task 3: Storage (SQLite + files)

**Files:** Create `backend/agemachine/schemas.py` (the models below) and `backend/agemachine/storage.py`. Test: `backend/tests/test_storage.py`.

**Interfaces:**
- Produces, in `schemas.py`:
  - `Gender = Literal["man","woman","other"]`
  - `ShotType = Literal["face","half_body","full_body"]`
  - `CheckIssue(code: str, message: str, blocking: bool)`
  - `PhotoCheck(shot_type: ShotType | None, width: int, height: int, faces: int, people: int, blur_score: float, yaw_deg: float | None, estimated_age: float | None, age_check_available: bool, issues: list[CheckIssue])` with a property `blocked -> bool`.
  - `SessionRecord(id, created_at, current_age, gender, shot_type, width, height, check: PhotoCheck)`
  - `ResultRecord(id, session_id, created_at, mode: Literal["slider","timeline","weight"], target_age: int, weight_step: str | None, seed: int, settings: dict, likeness: float | None)`
- Produces, in `storage.py`, `class Storage(root: Path)`:
  - `create_session(img, current_age, gender, check) -> SessionRecord`. Writes `sessions/<id>/original.png`. Ids are `uuid4().hex`. Timestamps are ISO UTC.
  - `add_result(session_id, img, record_fields: dict) -> ResultRecord`. Writes `sessions/<id>/results/<rid>.png`.
  - `list_sessions() -> list[SessionRecord]` (newest first) and `get_session(id) -> SessionRecord | None`.
  - `list_results(session_id) -> list[ResultRecord]`.
  - `original_path(session_id) -> Path` and `result_path(session_id, result_id) -> Path`.
  - `delete_result(session_id, result_id)`, `delete_session(id)` and `delete_all() -> int`. `delete_all` returns the number of sessions removed, removes the `sessions/` tree, and runs `VACUUM`.
  - Schema: tables `sessions(id TEXT PRIMARY KEY, created_at TEXT, current_age INT, gender TEXT, shot_type TEXT, width INT, height INT, check_json TEXT)` and `results(id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE, created_at TEXT, mode TEXT, target_age INT, weight_step TEXT, seed INT, settings_json TEXT, likeness REAL)`. `PRAGMA foreign_keys=ON`. The DB file is `root/agemachine.db`.
  - `class StorageError(Exception)`, raised with "Your disk is full. Free some space and try again." on `ENOSPC`, and "Age Machine can't write to <dir>. Pick another storage folder in Settings." on `EACCES`.

- [ ] **Step 1: Write the failing tests:**
  - `test_create_and_get_session`
  - `test_add_and_list_results`
  - `test_list_sessions_newest_first`
  - `test_delete_session_removes_files_and_rows`
  - `test_delete_all_empties_db_and_dir`: `sessions/` has no files and both tables have count 0.
  - `test_storage_path_with_spaces`: root is `tmp/"My Photos"`.
  - `test_disk_full_plain_message`: monkeypatch the PNG save to raise `OSError(errno.ENOSPC)`. Expect a `StorageError` with the message above, and no DB row.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the code. Write the file first, then the row, inside try/except so a failed write leaves no row.
- [ ] **Step 4: Run.** Expected: all pass.
- [ ] **Step 5: Commit.**

### Task 4: Photo check

**Files:** Create `backend/agemachine/photo_check.py`. Test: `backend/tests/test_photo_check.py`.

**Interfaces:**
- Consumes `PhotoCheck` and `CheckIssue` (Task 3).
- Produces:
  - `Detection(faces: list[FaceBox], people: int, pose_visible: set[str])`, where `FaceBox(x, y, w, h, score, yaw_deg: float | None)` and `pose_visible` holds landmark group names from `{"shoulders","hips","knees","ankles"}`.
  - `class Detector(Protocol): def detect(self, img) -> Detection`.
  - `class MediaPipeDetector(Detector)`. Uses face_detection (model_selection=1, min_conf 0.5) and pose (static_image_mode). People = max(face count, 1 if pose found). Yaw is estimated from the nose position between the eye keypoints: `yaw = asin(clamp((nose_x - mid_eye_x) / (eye_dist*0.9), -1, 1))` in degrees.
  - `blur_score(img) -> float`: variance of the Laplacian on grayscale, resized to a long side of 1024.
  - `classify_shot(det, img_h) -> ShotType`: `full_body` if knees or ankles are visible; `half_body` if hips or shoulders are visible and the face box height is under 35 % of the image; else `face`.
  - `check_photo(img, detector, estimator: AgeEstimator | None, current_age: int) -> PhotoCheck`. It calls `age_gate.evaluate` (Task 5) and merges its issues.
  - Thresholds, all warnings (`blocking=False`):
    - `small`: shorter side < 512 or face height < 128 px. "This photo is small, so results may look soft."
    - `blurry`: blur_score < 60. "This photo looks blurry, so results may lose detail."
    - `many_people`: people > 1. "There seems to be more than one person. Age Machine will change the largest face."
    - `turned`: |yaw| > 35. "Your face is turned away. A straight-on photo keeps your likeness best."
  - Blocking: `no_face` when faces == 0. "We couldn't find a face in this photo. Try a clearer photo where your face is visible."

- [ ] **Step 1: Write the failing tests**, using a `FakeDetector` from conftest:
  - `test_check_small_image_warns`
  - `test_blurry_warns`: a Gaussian-blurred image has a lower score than the sharp one, and the issue is present.
  - `test_many_people_warns`
  - `test_turned_warns`
  - `test_no_face_blocks`
  - `test_classify_shot`: three cases.
  - `@pytest.mark.mediapipe test_mediapipe_detects_synthetic_face`: run on `backend/tests/data/face.jpg`, a CC0 face photo added to the repo with its source noted in `backend/tests/data/README.md`. Expect faces == 1.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `photo_check.py`.
- [ ] **Step 4: Run** `pytest backend/tests/test_photo_check.py -v`. Expected: all pass.
- [ ] **Step 5: Commit.**

### Task 5: Age gate and safety decision logic

**Files:** Create `backend/agemachine/age_gate.py` and `backend/agemachine/safety.py`. Tests: `test_age_gate.py`, `test_safety.py`.

**Interfaces:**
- Produces, in `age_gate.py`:
  - `MIN_AGE = 18`, `MAX_TARGET = 60`, `MAX_CURRENT = 100`
  - `class AgeEstimator(Protocol): def estimate(self, img, face: FaceBox) -> list[float]`. Returns one estimate per underlying model, e.g. `[insightface_age, vit_age]`.
  - `evaluate(current_age: int, estimates: list[float] | None) -> list[CheckIssue]`:
    - `current_age < 18` → blocking `under_18_entered`: "Age Machine only works with adults. You entered an age under 18."
    - Any estimate `< 18` → blocking `looks_under_18`: "The person in this photo may be under 18, so Age Machine can't use it. Adults who look young can be refused too; there's no override."
    - `estimates is None` → blocking `age_check_missing`: "The age check isn't installed yet. Run setup to install it before generating."
  - `timeline_ages(current_age: int) -> list[int]`: from `[18,20,25,30,35,40,50,60]`, drop ages with `abs(a - current_age) <= 2`.
  - `validate_target(age: int) -> None`: raises `ValueError` outside 18–60.
- Produces, in `safety.py`:
  - `class SafetyClassifier(Protocol): def nsfw_score(self, img) -> float` (0–1).
  - `Verdict(allowed: bool, code: str | None, message: str | None)`.
  - `NSFW_THRESHOLD = 0.85`. This is a starting value, tuned in phase 2 against clothed samples.
  - `judge(img, face, classifier, estimator) -> Verdict`. NSFW ≥ threshold → `nsfw`: "This result was blocked because it may show nudity or revealing clothing. It wasn't saved. Try again with a new seed." Any age estimate < 18 → `looks_under_18_result`: "This result was blocked because the person may look under 18. It wasn't saved. Try again with a new seed." A missing classifier or estimator → `checks_missing`, not allowed.
- **Important:** `age_check_missing` blocks generation with real engines. When `settings.engine == "mock"`, the API lets the mock engine run with a visible banner: "Test mode: the age and safety checks aren't installed yet. Results are not real." (Task 7). With the mock engine, `judge` is called with `FakeClassifier`/`FakeEstimator` from `safety.py`'s `MockChecks`, which always allow.

- [ ] **Step 1: Write the failing tests:**
  - `test_entered_under_18_blocks`: 17 blocks, 18 is fine.
  - `test_any_estimate_under_18_blocks`: [25, 17.5] blocks.
  - `test_missing_estimator_blocks`
  - `test_timeline_skips_near_current`: 30 → [18,20,25,35,40,50,60]; 19 → [25,30,35,40,50,60].
  - `test_validate_target_bounds`: 17 and 61 raise; 18 and 60 pass.
  - `test_judge_nsfw_blocks`
  - `test_judge_under_18_result_blocks`
  - `test_judge_clean_allows`
  - `test_judge_missing_classifier_blocks`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4: Run.** Expected: all pass.
- [ ] **Step 5: Commit.**

### Task 6: Engine interface, mock engine, job queue

**Files:** Create `backend/agemachine/engine/{__init__,base,mock}.py` and `backend/agemachine/jobs.py`. Tests: `test_mock_engine.py`, `test_jobs.py`.

**Interfaces:**
- Produces:
  - `schemas.TransformRequest(current_age: int, target_age: int, gender: Gender, shot_type: ShotType, seed: int, options: dict = {})`, where `options` is free-form in phase 1 and typed in phase 4.
  - `engine.base.AgeTransformer` (Protocol): `name: str`, `load(settings) -> None`, `transform(img, req, progress: Callable[[float], None], cancelled: Callable[[], bool]) -> Image`, `unload() -> None`.
  - `engine.base.Cancelled(Exception)`.
  - `engine.get_engine(name: str) -> AgeTransformer`. Unknown names raise `ValueError`.
  - `MockEngine`: same size as the input. Older targets get a grey wash proportional to `(target-current)/42` and younger ones a warm brighten. It draws the label `"MOCK {target}"` in the corner, reports progress in 5 steps, checks `cancelled()` each step, and takes about 0.2 s in total.
  - `jobs.JobQueue(engine_factory, storage, checks)`, with one worker thread:
    - `submit(session_id, mode, ages: list[int], options) -> str`
    - `status(job_id) -> JobStatus`
    - `cancel(job_id)`
    - `cancel_all_and_wait(timeout=10)`
  - `JobStatus(id, state: Literal["queued","running","done","cancelled","failed"], progress: float, eta_seconds: float | None, done_results: list[str], blocked: list[dict], error: str | None)`
  - For each age the worker runs transform → `safety.judge` → `storage.add_result` only if allowed, otherwise it appends `{age, code, message}` to `blocked`. The seed is random per image (`secrets.randbelow(2**31)`) unless `options["seed"]` is set. ETA is the mean time per image × remaining images. Errors are mapped to plain messages (MemoryError → "Your Mac ran out of memory. Turn on low memory mode in Settings and try again.").

- [ ] **Step 1: Write the failing tests:**
  - `test_mock_same_size`
  - `test_mock_progress_monotonic`
  - `test_mock_cancel_raises`
  - `test_job_runs_and_saves`: 2 ages → done, and 2 results in storage.
  - `test_blocked_result_not_saved`: a checks stub that blocks age 40 → 1 saved, `blocked[0]["code"] == "nsfw"`.
  - `test_cancel_mid_job`
  - `test_failure_plain_message`: the engine raises MemoryError and the message matches.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the code.
- [ ] **Step 4: Run.** Expected: all pass.
- [ ] **Step 5: Commit.**

### Task 7: API

**Files:** Create `backend/agemachine/main.py`. Test: `backend/tests/test_api.py`.

**Interfaces:**
- Consumes everything above.
- Produces `create_app(settings: Settings | None = None, detector: Detector | None = None, estimator: AgeEstimator | None = None) -> FastAPI`, plus `python -m agemachine.main` → `offline.install()`, then uvicorn on 127.0.0.1:8765. Routes:
  - `POST /api/photos`: multipart `file`, `current_age: int`, `gender: Gender`. On a blocking check it returns 422 `{"check": PhotoCheck}` and stores **nothing**. Otherwise 201 `{"session": SessionRecord, "check": PhotoCheck}`. Files over 50 MB get 413 "This file is too big (over 50 MB)."
  - `GET /api/sessions`, `GET /api/sessions/{id}` (with results), `DELETE /api/sessions/{id}`, `DELETE /api/sessions/{id}/results/{rid}`.
  - `GET /api/sessions/{id}/original.png` and `GET /api/sessions/{id}/results/{rid}.png`. IDs are validated as 32 hex characters to prevent path traversal.
  - `POST /api/jobs` `{session_id, mode: "slider", target_age, options}` → `{job_id}`. A target outside 18–60 gives 422. A real engine without an age estimator gives 409 with the `age_check_missing` message.
  - `GET /api/jobs/{id}` → JobStatus. `POST /api/jobs/{id}/cancel`.
  - `GET /api/settings`, `PUT /api/settings`.
  - `GET /api/status` → `{engine, test_mode: bool, banner: str | None, age_check_available: bool}`.
  - `POST /api/delete-all` `{confirm: "DELETE"}`. Calls `jobs.cancel_all_and_wait()` and then `storage.delete_all()`. Returns `{deleted: n}`. A wrong confirm gives 400.
  - Static: `frontend/dist` mounted at `/`, with SPA fallback to `index.html`.
  - Error handler: `StorageError`, `ImageLoadError` and `ValueError` → JSON `{"message": ...}` with a plain message.

- [ ] **Step 1: Write the failing tests** (TestClient, FakeDetector, MockEngine):
  - `test_upload_ok_creates_session`
  - `test_upload_strips_exif`: the stored original has no EXIF.
  - `test_upload_no_face_refused`: 422, `no_face` present, and `list_sessions() == []`.
  - `test_upload_under_18_refused`: entered age 17 → 422.
  - `test_upload_too_big_413`
  - `test_job_slider_end_to_end`: upload, POST job at 50, poll until done, then GET the result PNG gives 200 and image/png.
  - `test_target_out_of_range_422`: 17 and 61.
  - `test_path_traversal_rejected`: `GET /api/sessions/..%2f../original.png` returns 404 or 422.
  - `test_delete_all_cancels_running_job`: a slow engine stub, submit, then delete-all → job cancelled, the sessions dir is empty, and the tables are empty.
  - `test_delete_all_requires_confirm`
  - `test_status_test_mode_banner`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `main.py`.
- [ ] **Step 4: Run** `pytest backend/tests -v -m "not mediapipe"`, then the full suite. Expected: all pass.
- [ ] **Step 5: Commit.**

### Task 8: Frontend (New, Create-slider, Results, Gallery, Settings) + Playwright smoke

**Files:** Create `age-machine/frontend/` (Vite React TS + Tailwind; `src/api.ts`, `src/pages/{New,Create,Results,Gallery,Settings}.tsx`, `src/components/{DropZone,Webcam,CheckCard,Progress,Banner}.tsx`) and `frontend/e2e/smoke.spec.ts`. Commit `frontend/dist`.

**Interfaces:**
- Consumes the Task 7 routes. `src/api.ts` exports typed functions mirroring them (`uploadPhoto`, `listSessions`, `getSession`, `createJob`, `getJob`, `cancelJob`, `getSettings`, `putSettings`, `getStatus`, `deleteAll`, `deleteSession`).
- UI rules:
  - Dark theme (`bg-neutral-950`, accent `amber-400`) with the system font stack.
  - Layout uses the full width. Result rows use `grid-cols-[repeat(auto-fill,minmax(320px,1fr))]`.
  - A routing hash, so no server routes are needed.
  - The New screen shows the reminder copy verbatim under the drop zone, an age number input (min 18, max 100), and gender as a three-way segmented control (Man / Woman / Other).
  - `CheckCard` lists issues: warnings in amber with a "Continue anyway" button, blocking issues in red with no continue button.
  - The webcam uses `getUserMedia` and captures to a canvas, then a JPEG blob, then the same upload.
  - The Create screen in phase 1 shows only the Slider tab enabled (18–60, default min(60, current+20)). The other tabs are visible but disabled, labelled "coming in a later phase".
  - Generate shows `Progress` with the ETA and Cancel.
  - Results show the image and the original side by side (the compare slider comes in phase 3), plus the blocked messages verbatim.
  - The Gallery shows session cards with a thumbnail, date and result count, plus open and delete.
  - Settings show the storage folder (text field), engine (mock only selectable in phase 1), low memory, and "Delete all my photos". The last opens a dialog that requires typing DELETE.
  - `Banner` shows `/api/status.banner` at the top of every page.

- [ ] **Step 1: Scaffold** with pinned versions. `npm run build` outputs `dist/`. Set Vite `base: "/"` and a dev proxy from `/api` to 8765.
- [ ] **Step 2: Write the failing e2e test** `smoke.spec.ts`. It starts the backend with `AGEMACHINE_HOME=tmp` and a test flag `AGEMACHINE_FAKE_DETECTOR=1`, which `main` honours only when set, to use FakeDetector. The test uploads `backend/tests/data/face.jpg` with age 30 → the check card appears → Continue → Create → slider 50 → Generate → result image visible → Gallery shows 1 session → Settings → Delete all (type DELETE) → Gallery is empty. Run with `--trace off`.
- [ ] **Step 3: Run it.** Expected: FAIL.
- [ ] **Step 4: Implement** the pages and components.
- [ ] **Step 5: Run** `npx playwright test --trace off`. Expected: PASS. Take a 2560×720 screenshot to check the ultrawide layout by eye.
- [ ] **Step 6: Commit,** including `dist/`.

### Task 9: Run/setup scripts and README

**Files:** Create `age-machine/run.sh`, `run.bat`, `setup.sh`, `setup.bat` and `README.md`.

**Interfaces:**
- `setup.sh`:
  - Checks macOS / Linux and the free disk space; warns if under 30 GB, which is needed for phase 2 models.
  - Installs `uv` via its official installer if missing (after asking Y/N).
  - Runs `uv venv -p 3.11 .venv` and `uv pip install -r requirements.txt`.
  - Prints "Setup done. Start Age Machine with ./run.sh". Idempotent.
- `run.sh`:
  - Exports the offline env vars.
  - Runs `.venv/bin/python -m agemachine.main` with `PYTHONPATH=backend`.
  - Opens `http://127.0.0.1:8765` with `open` (macOS) or `xdg-open`.
  - If `.venv` is missing it prints "Run ./setup.sh first." and exits 1.
- The `.bat` files are equivalents, marked untested in the README.
- The README is written for a non-programmer: what it is, privacy promise, requirements (macOS Apple Silicon, 30 GB free), setup, run, where the photos are kept, delete-all, troubleshooting (plain-language error list), and a licence table (filled in fully in phase 2).

- [ ] **Step 1:** Write the scripts.
- [ ] **Step 2:** On a clean clone, run `./setup.sh` then `./run.sh &`, then `curl -s 127.0.0.1:8765/api/status`. Expected: JSON with `"test_mode": true`.
- [ ] **Step 3:** Confirm the server is not reachable on a non-loopback interface: `curl --max-time 2 http://$(hostname -I | awk '{print $1}'):8765/api/status` should fail to connect.
- [ ] **Step 4:** Write the README.
- [ ] **Step 5: Commit** and push the branch.

### Phase 1 exit check

- [ ] `pytest backend/tests -v` is all green, including the mediapipe-marked test.
- [ ] The Playwright smoke test is green.
- [ ] Tell the user how to try it on the Mac: `git pull`, `./setup.sh`, `./run.sh`. Say what works (upload, check, mock results, gallery, delete all) and what's deliberately not real yet (the image engine, age estimation and the NSFW check, all coming in phase 2). Then stop for their feedback.
