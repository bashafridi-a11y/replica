# Age Machine — Phase 2 Implementation Plan (real engine, models, hardware check, offline check)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a one-time setup that downloads the models (with sizes and licences shown, and a Y/N prompt), the age slider makes real, photoreal, clearly-you results on the Mac with Wi-Fi off. Each result gets a likeness score. The real age check and nudity check guard every upload and every result.

**Architecture:** Phase 1's protocols get real implementations. `face.py` wraps InsightFace (antelopev2) for the face box, keypoints, embedding and one age estimate. `classifiers.py` adds the ViT age estimator and the Falconsai NSFW classifier. `engine/` gains a pure prompt builder, pure strength/scale rules, a MediaPipe-to-OpenPose skeleton renderer, a mask compositor, a vendored copy of the InstantID SDXL img2img pipeline, and `SdxlInstantIdEngine`, which ties them together. `models.py` + `models.json` describe and fetch every model file, pinned by revision and checked by SHA-256. `hardware.py` reports what the Mac can do. All heavy pieces are injected, so the default test run needs no model weights.

**Tech Stack:** Phase 1 stack, plus torch 2.16.0 (MPS on the Mac), diffusers 0.43.0, transformers 5.27.1, accelerate 1.16.0, safetensors 0.8.0, onnxruntime 1.32.0, insightface 2.2, huggingface-hub 2.8.0 (setup only).

**Spec:** `docs/superpowers/specs/2026-12-21-age-machine-design.md` (sections 3, 6, 7, 8, 10, 11, 13, 14).

## Global Constraints

- Everything in phase 1's Global Constraints still holds: 127.0.0.1:8765 only, offline env and socket guard first, no CDN, plain-sentence errors, exact pins, commit trailers.
- Models are downloaded **only** by `setup.sh` (via `python -m agemachine.models setup`), never by the running app. The app loads with `local_files_only=True` from `age-machine/models/`.
- Sources: official Hugging Face repos only, each pinned to a commit `revision` in `models.json`, each file checked by size and SHA-256 after download.
- Safety is always on and is never a setting: entered age < 18 refuses; either age estimate < 18 refuses (upload and result); NSFW score ≥ 0.85 blocks the result. A blocked result is never written to disk.
- Every positive prompt contains, verbatim: `adult, fully clothed, everyday clothing, non-revealing`.
- Every negative prompt contains, verbatim: `child, teen, teenager, underage, minor, nude, nudity, revealing clothing, cartoonish, plastic skin, different person, extra fingers, changed background`.
- Target age 18–60, current age 18–100 (unchanged; 422 outside, never clamped in the API).
- Strength runs from 0.35 (age gap ≤ 5) to 0.70 (gap ≥ 40), linear in between. Identity weight rises with strength.
- Working size: long side 1024 px (768 in low-memory mode), both sides multiples of 8.
- Low-memory mode: 768 px, attention slicing, VAE tiling, 25 % fewer steps, and no pose ControlNet loaded.
- The app never offers an override for any age or safety block.
- The user's own photos are never committed and never leave the machine.
- Tests: the default `pytest` run loads no model weights. Marker `ml` = needs the ML packages but no weights (tiny random models). Marker `models` = needs downloaded weights, and is excluded by default via `addopts = -m "not models"`.

## Decisions taken in this plan (differ from or sharpen the spec)

1. **Pose image from MediaPipe, not controlnet_aux.** The OpenPose body weights in `lllyasviel/Annotators` are CMU's non-commercial model. MediaPipe Pose (already used, Apache-2.0) gives 33 landmarks. We map them to the 18-point OpenPose layout and draw the standard coloured skeleton that the xinsir ControlNet expects. No Annotators download.
2. **Person mask** comes from MediaPipe Selfie Segmentation (in the same wheel).
3. **img2img + composite**, not a separate inpaint pipeline. The vendored InstantID img2img pipeline generates the whole frame, then pixels outside the dilated person mask are pasted back from the original with a feathered edge. This gives the same result as inpainting and is one pipeline fewer.
4. **ViT age estimate = expected age.** This is the probability-weighted mean of the bin midpoints of `dima806/facial_age_image_detection`, not its top bin. In the spike, the top bin put the adult astronaut in "16-20" (false refusal), while the expected age read 25.4. InsightFace read 50. Both values go to the existing "any estimate < 18 refuses" rule.
5. **Face restore (GFPGAN) moves to phase 6.** Its `basicsr` dependency does not install cleanly on current Python/torch. The Settings toggle stays visible but disabled, labelled "Coming in a later update".
6. **antelopev2 source:** the official `InstantX/InstantID` Hugging Face *Space*, folder `models/antelopev2/` (the InsightFace GitHub release link is broken). Licence: InsightFace non-commercial research. This is fine for personal use, and setup shows it.
7. **insightface is installed with `--no-deps`.** It depends on `opencv-python`, which clashes with our `opencv-contrib-python` (both provide `cv2`). Its real deps are listed by hand in `requirements-ml.txt`.
8. **Engine setting gains `"auto"`** (new default). It means the real engine when the models are present, else mock.
9. **Vendored InstantID code** has two patches: `MultiControlNetModel` is imported from `diffusers` (its old path is gone in 0.43), and `torch.load(..., weights_only=True)`. Both are verified by the spike: the real `ip-adapter.bin` loads strictly with all keys matched.

## Review Focus

1. **Setup interrupted halfway** (Wi-Fi drop, Ctrl-C): the next run of setup resumes, a partial file never counts as present, and the app says "The AI models aren't fully downloaded yet. Run setup.sh again." Tests: `test_status_partial_file_is_missing`, `test_engine_load_refuses_when_models_missing` (Tasks 1, 7).
2. **A result with no detectable face** (turned head, artefact): it is blocked with "we couldn't check this result", not wrongly called under 18, and not saved. Test: `test_judge_blocks_result_without_face` (Task 3).
3. **Cancel during a 2-minute generation** stops at the next diffusion step, and nothing is saved. Test: `test_cancel_interrupts_between_steps` (Task 7).
4. **Low-memory mode switched on while the engine is loaded**: the next job reloads with 768 px and no pose ControlNet. Test: `test_engine_reloads_when_low_memory_changes` (Task 8).
5. **MPS out-of-memory** ("MPS backend out of memory …") becomes the plain low-memory message. Test: `test_plain_error_mps_oom` (Task 8).

---

## File map (new or changed)

```
age-machine/
  requirements-ml.txt            NEW  torch, diffusers, … (pinned); insightface via --no-deps
  models.json                    NEW  manifest: id, title, purpose, licence, licence_url, repo, repo_type, revision, files[{path,size,sha256}]
  tools/make_manifest.py         NEW  dev-only: fills sizes + sha256 from the HF API at the pinned revision
  setup.sh / setup.bat           CHG  hardware report, ML deps, model download step
  run.sh / run.bat               CHG  PYTORCH_ENABLE_MPS_FALLBACK=1
  check_offline.sh               NEW  strict guard + one real generation → PASS/FAIL
  pyproject.toml                 CHG  markers ml, models; addopts -m "not models"
  README.md                      CHG  setup download, licences, speed, honest limits, offline check
  backend/agemachine/
    models.py                    NEW  manifest, status, verify, download CLI
    hardware.py                  NEW  report + warnings, CLI
    face.py                      NEW  FaceInfo, FaceAnalyzer protocol, InsightFaceAnalyzer, likeness()
    classifiers.py               NEW  expected_age(), ViTAgeEstimator, CombinedEstimator, FalconsaiClassifier
    selfcheck.py                 NEW  one real generation for check_offline.sh
    safety.py                    CHG  no-face-in-result verdict
    config.py                    CHG  engine "auto" + resolve_engine()
    jobs.py                      CHG  TransformResult, likeness, stage text, options model, lock fix, avg seconds
    main.py                      CHG  real estimator/classifier, engine reload key, settings rules, status fields
    schemas.py                   CHG  JobOptions
    engine/base.py               CHG  TransformResult
    engine/mock.py               CHG  returns TransformResult
    engine/__init__.py           CHG  get_engine("sdxl_instantid")
    engine/prompts.py            NEW  build_prompt()
    engine/params.py             NEW  strength_for(), identity_for(), steps_for(), working_size()
    engine/pose.py               NEW  MP_TO_OPENPOSE, openpose_image()
    engine/composite.py          NEW  composite(), PersonSegmenter
    engine/sdxl_instantid.py     NEW  SdxlInstantIdEngine
    engine/vendor/instantid/     NEW  pipeline_stable_diffusion_xl_instantid_img2img.py, LICENSE (Apache-2.0), NOTICE.md (what was patched)
  backend/tests/                 test_models, test_hardware, test_face, test_classifiers, test_prompts, test_params,
                                 test_pose, test_composite, test_vendor_pipeline (ml), test_sdxl_engine,
                                 test_real_models (models); test_safety/test_jobs/test_api/test_config extended
  frontend/src/                  CHG  Banner states, likeness on results, time estimate, Settings hardware/engine/face-restore
```

---

### Task 1: ML requirements, model manifest and downloader

**Files:**
- Create: `requirements-ml.txt`, `models.json`, `tools/make_manifest.py`, `backend/agemachine/models.py`, `backend/tests/test_models.py`
- Modify: `setup.sh`, `setup.bat`, `pyproject.toml`, `.gitignore` (keep `models/` ignored)

**Interfaces:**
- Produces:
  - `ModelFile(path: str, size: int, sha256: str)`
  - `ModelEntry(id, title, purpose, licence, licence_url, repo, repo_type: Literal["model","space"], revision, files: list[ModelFile])` (pydantic)
  - `load_manifest(path: Path = APP_DIR / "models.json") -> list[ModelEntry]`
  - `entry_dir(models_dir: Path, entry: ModelEntry) -> Path` returns `models_dir / entry.id`
  - `verify_file(path: Path, f: ModelFile) -> bool` (size first, then SHA-256 in 8 MB chunks)
  - `status(models_dir: Path, manifest) -> ModelStatus(ready: bool, missing: list[str])` checks sizes only (fast). SHA-256 is checked once at download and written to a `.verified` marker next to the file.
  - `human_size(n: int) -> str`
  - `plan_table(manifest) -> str`
  - `setup(models_dir, manifest, fetch, ask, out) -> int`, where `fetch(entry, file, dest) -> None` and `ask(prompt) -> bool`
  - CLI: `python -m agemachine.models setup [--yes]` and `python -m agemachine.models status`
  - `MODELS_NOT_READY = "The AI models aren't fully downloaded yet. Run setup.sh again."`

Manifest ids, repos and files:

| id | repo (type) | files |
|---|---|---|
| `realvisxl` | `SG161222/RealVisXL_V5.0` | `model_index.json`, `scheduler/*`, `tokenizer/*`, `tokenizer_2/*`, `text_encoder/model.fp16.safetensors` + config, `text_encoder_2/model.fp16.safetensors` + config, `unet/diffusion_pytorch_model.fp16.safetensors` + config |
| `vae_fp16_fix` | `madebyollin/sdxl-vae-fp16-fix` | `config.json`, `diffusion_pytorch_model.safetensors` |
| `instantid` | `InstantX/InstantID` | `ip-adapter.bin`, `ControlNetModel/config.json`, `ControlNetModel/diffusion_pytorch_model.safetensors` |
| `openpose_sdxl` | `xinsir/controlnet-openpose-sdxl-1.0` | `config.json`, `diffusion_pytorch_model.safetensors` |
| `antelopev2` | `InstantX/InstantID` (space) | `models/antelopev2/{1k3d68,2d106det,genderage,glintr100,scrfd_10g_bnkps}.onnx` |
| `nsfw` | `Falconsai/nsfw_image_detection` | `config.json`, `model.safetensors`, `preprocessor_config.json` |
| `age_vit` | `dima806/facial_age_image_detection` | `config.json`, `model.safetensors`, `preprocessor_config.json` |

Licences: OpenRAIL++-M, MIT, Apache-2.0, Apache-2.0, InsightFace non-commercial research, Apache-2.0, Apache-2.0. `make_manifest.py` re-reads each from the repo card and fails if the card's licence differs.

- [ ] **Step 1: Write `requirements-ml.txt`.** Pins: torch==2.16.0, diffusers==0.43.0, transformers==5.27.1, accelerate==1.16.0, safetensors==0.8.0, tokenizers==0.23.3, onnxruntime==1.32.0, onnx==1.22.0, scipy==1.17.1, scikit-image==0.26.0, tqdm==4.70.2, requests (pin current), huggingface-hub==2.8.0. Add the comment `# insightface==2.2 is installed by setup.sh with --no-deps (it would pull opencv-python, which clashes with opencv-contrib-python)`. Install into `.venv`, then run `python -c "import torch, diffusers, insightface, cv2; print(cv2.__file__)"`. Expected: it imports, and cv2 comes from opencv-contrib.

- [ ] **Step 2: Write `tools/make_manifest.py`** (dev only, needs network). For each entry, resolve `revision` = the repo's current commit sha, list the files by the patterns above, and take `size` and `lfs.sha256` from `HfApi().get_paths_info(..., expand=True)`. Small non-LFS files are downloaded and hashed. Write `models.json`, run it, and commit the result. Record the total in the commit message (expected ≈ 15–16 GB).

- [ ] **Step 3: Write failing tests in `test_models.py`.**
  - `test_manifest_is_complete`: 7 entries; every entry has a non-empty licence and licence_url, a 40-hex revision, and files with size > 0 and a 64-hex sha256. Repos are exactly the seven above.
  - `test_status_all_present` / `test_status_partial_file_is_missing`: in tmp_path, write files with the right and wrong sizes, using a fake manifest.
  - `test_verify_file_checks_hash`.
  - `test_human_size`: `human_size(1_500_000_000) == "1.5 GB"` and `human_size(340_000_000) == "340 MB"`.
  - `test_plan_table_lists_licence_and_total`: the table contains every title, every licence, the InsightFace line containing "non-commercial", and a final line `Total download: X GB`.
  - `test_setup_declined_downloads_nothing`: `ask` returns False, so `fetch` is never called and the return code is 1.
  - `test_setup_skips_present_and_verifies_new`: the fake `fetch` writes the right bytes for one file and wrong bytes for another. Expect the return code to be non-zero and the message to name the bad file. The bad file is deleted.
  - `test_models_module_never_installs_guard_on_import`: `import agemachine.models` leaves `socket.socket.connect` unpatched.

- [ ] **Step 4: Run** `pytest backend/tests/test_models.py -v`. Expected: FAIL (no module).

- [ ] **Step 5: Implement `models.py`.** The real `fetch` calls `hf_hub_download(repo_id, filename, repo_type, revision, local_dir=entry_dir)`. It downloads into the entry dir and resumes partial downloads. Everything prints in plain sentences.

- [ ] **Step 6: Run tests.** Expected: PASS.

- [ ] **Step 7: Extend `setup.sh`.**
  1. Install `requirements-ml.txt`, then `uv pip install --no-deps insightface==2.2`.
  2. Run `python -m agemachine.hardware` (Task 2; guard the call until it exists).
  3. Run `python -m agemachine.models setup`, which shows the table and asks "Download now? [Y/n]".
  4. Change the free-disk warning threshold to 30 GB, already there.

  Mirror the same steps in `setup.bat` (untested, as in phase 1). Add pytest markers `ml` and `models`, and `addopts = -m "not models"`.

- [ ] **Step 8: Commit** with the message "Add model manifest, downloader and ML requirements".

### Task 2: Hardware check

**Files:**
- Create: `backend/agemachine/hardware.py`, `backend/tests/test_hardware.py`

**Interfaces:**
- Produces:
  - `HardwareReport(os: str, machine: str, chip: str | None, memory_gb: float, free_disk_gb: float, mps: bool | None, torch_version: str | None)`
  - `probe(models_dir: Path, run=subprocess.run) -> HardwareReport`. On macOS it gets the chip from `sysctl -n machdep.cpu.brand_string` and memory from `sysctl -n hw.memsize`. On Linux and other systems it uses `os.sysconf`. MPS is `torch.backends.mps.is_available()` if torch imports, else None.
  - `advice(r: HardwareReport) -> list[str]`
  - `seconds_per_image_guess(r) -> int`
  - CLI `python -m agemachine.hardware` prints the report and the advice

- [ ] **Step 1: Failing tests.**
  - `test_advice_m1_max_32gb_is_clean`: chip "Apple M1 Max", 32 GB, 200 GB free, mps True gives `[]`.
  - `test_advice_low_memory`: 16 GB gives exactly `"Your Mac has 16 GB of memory. Turn on low memory mode in Settings."`.
  - `test_advice_no_mps`: gives `"This computer can't use the Apple graphics chip, so each image will take many minutes."`.
  - `test_advice_low_disk`: 20 GB free gives `"You have 20 GB free. Setup needs about 30 GB."`.
  - `test_probe_uses_sysctl_on_mac`: monkeypatch `platform.system` to "Darwin" and pass a fake `run`.
  - `test_seconds_guess`: mps → 120, no mps → 900.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Thresholds: memory < 24 GB → low-memory advice; free disk < 30 GB → disk advice.
- [ ] **Step 4: Run, expect PASS.** Then run `python -m agemachine.hardware`. Expected: the container's report prints with no traceback.
- [ ] **Step 5: Commit.**

### Task 3: Face analysis, age estimators, NSFW classifier, result-without-face rule

**Files:**
- Create: `backend/agemachine/face.py`, `backend/agemachine/classifiers.py`, `backend/tests/test_face.py`, `backend/tests/test_classifiers.py`, `backend/tests/test_real_models.py` (marker `models`)
- Modify: `backend/agemachine/safety.py`, `backend/tests/test_safety.py`

**Interfaces:**
- Consumes: `FaceBox`, `AgeEstimator`, `SafetyClassifier`, `MIN_AGE`, `entry_dir`, `MODELS_DIR`.
- Produces:
  - `FaceInfo(box: FaceBox, kps: np.ndarray (5,2) float32, embedding: np.ndarray (512,) L2-normalised, age: float)` (dataclass)
  - `FaceAnalyzer` protocol with `analyze(img: Image.Image) -> list[FaceInfo]`, largest first
  - `InsightFaceAnalyzer(models_dir)`: `FaceAnalysis(name="antelopev2", root=entry_dir(...)/"..", providers=["CPUExecutionProvider"])`, `det_size=(640, 640)`. Lay out the folder so InsightFace finds `<root>/models/antelopev2/*.onnx`; the manifest's file paths already have this shape.
  - `likeness(a: np.ndarray, b: np.ndarray) -> int`: `round(clip(dot(a, b), 0, 1) * 100)`
  - `LIKENESS_RETRY = 40`
  - `parse_bin(label: str) -> float`: `"01"`→1, `"13-15"`→14, `"90+"`→92
  - `expected_age(probs: Sequence[float], labels: Sequence[str]) -> float`
  - `ViTAgeEstimator(models_dir)` with `.age(face_crop) -> float`
  - `face_crop(img, box: FaceBox, margin=0.4) -> Image`
  - `CombinedEstimator(analyzer: FaceAnalyzer, vit)` with `.estimate(img, face) -> list[float]`. It returns `[]` when InsightFace finds no face; otherwise it returns `[insightface_age, vit_expected_age]` for the largest face (or the one nearest `face` when given).
  - `FalconsaiClassifier(models_dir)` with `.nsfw_score(img) -> float`, the probability of label `"nsfw"`
  - In `safety.py`: `NO_FACE_RESULT` code `"no_face_result"` with the message `"We couldn't check this result because no face was found in it. It wasn't saved. Try again with a new seed."`

- [ ] **Step 1: Failing tests.**
  - `test_parse_bin` and `test_expected_age_weighted`: probs `[0.5, 0.5]` and labels `["21-25", "41-45"]` give 33.0.
  - `test_expected_age_rejects_length_mismatch`.
  - `test_likeness_same_is_100_opposite_is_0`.
  - `test_face_crop_margin_clamped_to_image`.
  - `test_combined_returns_both_ages`, using a fake analyzer and a fake vit.
  - `test_combined_no_face_returns_empty`.
  - `test_judge_blocks_result_without_face`: the estimator returns `[]`, so the verdict code is `"no_face_result"`. (Phase 1's empty-list rule at *upload* stays: there it still refuses as `looks_under_18`.)
  - `test_judge_nsfw_checked_before_age`: keep as is.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
  - `judge` gets `face_found = bool(ages)` and branches on it.
  - The transformers classes load with `local_files_only=True`, use `AutoImageProcessor` + `AutoModelForImageClassification`, and run on CPU in float32.
  - Every class imports torch/transformers/insightface lazily, inside `__init__`, so the default tests never import them.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Write `test_real_models.py` (marker `models`).** On `tests/data/astronaut.png`:
  - one face; InsightFace age ≥ 18; ViT expected age ≥ 18;
  - `CombinedEstimator.estimate` gives 2 values, all ≥ 18;
  - the NSFW score is < 0.5;
  - likeness of the face with itself is ≥ 99.

  These run in Task 10.
- [ ] **Step 6: Commit.**

### Task 4: Prompt builder and generation parameters

**Files:**
- Create: `backend/agemachine/engine/prompts.py`, `backend/agemachine/engine/params.py`, `backend/tests/test_prompts.py`, `backend/tests/test_params.py`

**Interfaces:**
- Produces:
  - `PromptOptions(face=True, hair=True, body=True, posture=True, clothing: Literal["keep","match_age"]="keep", baldness: float = 0.0)` (pydantic; extended in phase 4)
  - `SAFE_POSITIVE = "adult, fully clothed, everyday clothing, non-revealing"`
  - `SAFE_NEGATIVE` = the verbatim negative list from the Global Constraints
  - `age_band(age) -> Literal["18-25","26-39","40-49","50-60"]`
  - `build_prompt(current_age, target_age, gender, shot_type, opts) -> tuple[str, str]`
  - `strength_for(current, target) -> float`
  - `identity_for(strength) -> tuple[float, float]`, returning `(ip_adapter_scale, identitynet_scale)`
  - `POSE_SCALE = 0.5`
  - `steps_for(quality: str, low_memory: bool) -> int`
  - `working_size(w, h, low_memory) -> tuple[int, int]`

Values:
- **Steps:** quality `"fast"`=20, `"balanced"`=28, `"best"`=36. Low memory gives `round(n * 0.75)`.
- **Identity:** `ip = 0.6 + (s - 0.35) / 0.35 * 0.3` and `idnet = 0.6 + (s - 0.35) / 0.35 * 0.3`, each clamped to [0.6, 0.9]. These are starting values; the spec tunes them in phase 4.
- **Gender word:** man → "man", woman → "woman", other → "person".
- **Age-gap wording:**
  - Ageing by more than 15 years adds the "visibly aged" vocabulary for the band.
  - Going younger adds "youthful skin, fewer wrinkles". It also adds "younger-looking" (in place of "teen" or "young-looking") when the target age is 18–25.
  - Band vocabularies (face / hair / skin) are written by the implementer. Each is under 12 words, contains no body-part terms other than face, hair, skin, eyes and hands, and contains no word from `SAFE_NEGATIVE`.

- [ ] **Step 1: Failing tests.**
  - `test_safe_clauses_always_present`: for every target in `range(18, 61)` × gender × shot × clothing, `SAFE_POSITIVE in pos` and `SAFE_NEGATIVE in neg`.
  - `test_positive_never_mentions_minors`: none of "child", "teen", "kid", "boy", "girl", "young-looking" is in `pos.lower()` for any input. (Use word-boundary regex so "teenager" can't sneak in.)
  - `test_target_age_in_prompt`: `"45 year old man"` is in `pos`.
  - `test_toggles_remove_clauses`: with `hair=False`, no hair vocabulary; with `face=False`, no wrinkle or skin words.
  - `test_baldness_only_with_hair`.
  - `test_clothing_match_age_adds_clause`.
  - `test_age_band_edges`: 25 → "18-25", 26 → "26-39", 40 → "40-49", 60 → "50-60".
  - `test_strength_endpoints_and_monotone`: gap 0 → 0.35, gap 5 → 0.35, gap 40 → 0.70, gap 42 → 0.70, 22.5 → 0.525. Use the absolute gap, so younger works too.
  - `test_identity_rises_with_strength`.
  - `test_steps_for`: balanced 28, balanced+low 21.
  - `test_working_size_multiple_of_8`: (4032, 3024) → long 1024, both % 8 == 0, aspect within 1 %; low memory → long 768.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** `working_size` may reuse `imaging.fit_for_model` if its rounding matches; otherwise it becomes the single source and `fit_for_model` calls it.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit.**

### Task 5: Pose skeleton and composite

**Files:**
- Create: `backend/agemachine/engine/pose.py`, `backend/agemachine/engine/composite.py`, `backend/tests/test_pose.py`, `backend/tests/test_composite.py`

**Interfaces:**
- Produces:
  - `MP_TO_OPENPOSE: list[int | tuple[int, int]]`: 18 OpenPose points from MediaPipe indices. In order: nose 0, neck = mid(11, 12), r_shoulder 12, r_elbow 14, r_wrist 16, l_shoulder 11, l_elbow 13, l_wrist 15, r_hip 24, r_knee 26, r_ankle 28, l_hip 23, l_knee 25, l_ankle 27, r_eye 5, l_eye 2, r_ear 8, l_ear 7.
  - `LIMBS` and `COLORS`: the standard 17-limb OpenPose body layout and its 18 colours (the published OpenPose/ControlNet colour table; cite the source in a comment).
  - `openpose_image(landmarks: list[tuple[float, float, float]] | None, size: tuple[int, int], min_vis=0.5) -> Image.Image | None`. Inputs are normalised (x, y, visibility). Output is a black RGB canvas with limbs as ellipses (stick width 4) and joints as circles (radius 4). It returns None when fewer than 4 points are visible.
  - `MediaPipePose.landmarks(img) -> list[tuple] | None`, a small wrapper reusing `mp.solutions.pose`, static mode.
  - `composite(original: Image, generated: Image, mask: Image (L), dilate_px: int, feather_px: int) -> Image`
  - `PersonSegmenter.mask(img) -> Image (L)`, `mp.solutions.selfie_segmentation` model 0, thresholded at 0.5
  - `mask_params(w, h) -> tuple[int, int]`, returning `(dilate = round(0.03 * max(w, h)), feather = round(0.015 * max(w, h)))`

- [ ] **Step 1: Failing tests.**
  - `test_mapping_has_18_points`.
  - `test_openpose_draws_shoulder_limb_colour`: synthetic landmarks for a standing figure. The pixel at the midpoint between the neck and the right shoulder equals the colour of limb 0 (±10 per channel), and the background corner is black.
  - `test_openpose_none_when_not_visible`.
  - `test_composite_keeps_background`: outside the dilated and feathered mask, pixels equal the original exactly.
  - `test_composite_uses_generated_inside`: deep inside the mask, they equal the generated image.
  - `test_composite_requires_same_size` raises `ValueError`.
  - `@pytest.mark.mediapipe test_segmenter_on_astronaut`: the mask covers more than 20 % of the image, and its centre pixel is 255.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.** Use `ImageFilter.MaxFilter` for dilation (odd size, applied as repeated passes for large radii, or `cv2.dilate` with an elliptical kernel) and `GaussianBlur(feather_px)`, then `Image.composite`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit.**

### Task 6: Vendored InstantID pipeline

**Files:**
- Create: `backend/agemachine/engine/vendor/__init__.py`, `backend/agemachine/engine/vendor/instantid/__init__.py`, `.../pipeline_stable_diffusion_xl_instantid_img2img.py`, `.../LICENSE`, `.../NOTICE.md`, `backend/tests/test_vendor_pipeline.py` (marker `ml`)

**Interfaces:**
- Produces: `StableDiffusionXLInstantIDImg2ImgPipeline`, `draw_kps(image, kps) -> Image`, and the `load_ip_adapter_instantid(path, image_emb_dim=512, num_tokens=16, scale)` and `set_ip_adapter_scale(scale)` methods, all exported from `engine.vendor.instantid`.

- [ ] **Step 1: Copy the file.** Copy it from `github.com/InstantID/InstantID` at a pinned commit (record the sha in NOTICE.md) with its Apache-2.0 LICENSE.
- [ ] **Step 2: Write the failing test** `test_tiny_pipeline_runs_with_two_controlnets`. It builds a tiny random SDXL setup in-test, as in the spike:
  - UNet with `block_out_channels=(32, 64)`, `cross_attention_dim=64`, `addition_embed_type="text_time"`, `addition_time_embed_dim=8`, `projection_class_embeddings_input_dim=80`;
  - two ControlNets from the same config;
  - a tiny VAE and two tiny CLIP text encoders (`hidden_size=32`, `projection_dim=32`);
  - a `CLIPTokenizer` built from a 10-token `vocab.json` and an empty `merges.txt` written to tmp_path;
  - a fake `ip-adapter.bin` saved from correctly-shaped `Resampler` and `IPAttnProcessor` modules, loaded with `load_ip_adapter_instantid`.

  It then runs 2 steps at 128×128 with `image_embeds=torch.randn(512)`, `control_image=[kps_img, pose_img]` and `controlnet_conditioning_scale=[0.8, 0.5]`. Assert the output is a 128×128 PIL image and that `callback_on_step_end` was called twice.
- [ ] **Step 3: Run, expect FAIL** (ImportError `diffusers.pipelines.controlnet.multicontrolnet`).
- [ ] **Step 4: Apply the two patches** (Decision 9), plus a third: remove the `cuda()` helper that hard-codes CUDA. Each patch is listed in NOTICE.md.
- [ ] **Step 5: Run, expect PASS.**
- [ ] **Step 6: Commit.**

### Task 7: SDXL InstantID engine

**Files:**
- Create: `backend/agemachine/engine/sdxl_instantid.py`, `backend/tests/test_sdxl_engine.py`
- Modify: `engine/base.py`, `engine/mock.py`, `engine/__init__.py`, `backend/tests/test_mock_engine.py`

**Interfaces:**
- Consumes: Tasks 1, 3, 4, 5 and 6 as named in their Interfaces blocks.
- Produces:
  - In `base.py`: `TransformResult(image: Image.Image, likeness: int | None, info: dict)` (dataclass). `AgeTransformer.transform(...) -> TransformResult`. `EngineError(Exception)` carries a plain message for the user.
  - `MockEngine.transform` returns `TransformResult(img, None, {})`.
  - `SdxlInstantIdEngine(models_dir=MODELS_DIR, pipe_factory=None, analyzer=None, pose=None, segmenter=None)` with `name = "sdxl_instantid"` and `is_mock = False`. The injectables default to the real classes; tests pass fakes.
  - `load(settings)`: raises `EngineError(MODELS_NOT_READY)` if `models.status` is not ready. Device is `"mps"` if available, else `"cpu"`; dtype is float16 on mps, bfloat16 on cpu. It builds the pipe from local dirs with `local_files_only=True` and uses the fp16-fix VAE. In low-memory mode it uses `MultiControlNetModel([identitynet])` only, `enable_attention_slicing()` and `vae.enable_tiling()`. It also sets `os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")` before importing torch.
  - `load_key(settings) -> tuple` returns `(name, low_memory)`, which the app uses to decide on a reload (Task 8).
  - `transform(img, req, progress, cancelled) -> TransformResult`:
    1. Analyse the face. No face raises `EngineError("We couldn't find a face in this photo for the AI to work with.")`.
    2. Work out the working size.
    3. Prompt from `build_prompt(..., PromptOptions(**req.options.get("prompt", {})))`.
    4. Strength and identity from params; steps from `steps_for(settings.quality, low_memory)`.
    5. Control images: `draw_kps` at the working size. Add the pose image only if `shot_type != "face"`, not low memory, and `openpose_image` is not None (otherwise run identity only, with scale list length 1).
    6. Run with `torch.Generator(device="cpu").manual_seed(req.seed)` (CPU generator for reproducibility across devices). In `callback_on_step_end`, report `progress((i + 1) / steps_total)`; on `cancelled()` set `pipe._interrupt = True`, and after the call raise `Cancelled`.
    7. Resize back to the original size and composite with the person mask and `mask_params`.
    8. Likeness against the original embedding. If no face is found in the result, likeness is None.
    9. If likeness < `LIKENESS_RETRY`, retry **once** with seed + 1, ip and idnet scales each + 0.15 (capped at 1.0), and keep whichever attempt has the higher likeness. Progress maps attempt 1 to [0, 0.5] and attempt 2 to [0.5, 1.0] only when a retry happens.
    10. `info = {seed_used, strength, ip_scale, idnet_scale, steps, pose_used, retried, width, height}`.
  - `unload()` drops the pipe and calls `torch.mps.empty_cache()` when on MPS.

- [ ] **Step 1: Failing tests (all fakes, no torch weights).** `FakePipe` records its kwargs, calls the callback for each step, and returns a solid-colour image of the requested size. `FakeAnalyzer` returns scripted `FaceInfo` lists per call. Tests:
  - `test_engine_load_refuses_when_models_missing`: message equals `MODELS_NOT_READY`.
  - `test_transform_face_shot_uses_identity_only`: one control image, and `controlnet_conditioning_scale` has length 1.
  - `test_transform_full_body_adds_pose`: length 2, with the second value `POSE_SCALE`.
  - `test_low_memory_never_uses_pose`.
  - `test_output_restored_to_original_size`.
  - `test_background_pasted_back`: the corner pixel equals the original.
  - `test_prompt_contains_safe_clauses`: from the FakePipe kwargs.
  - `test_cancel_interrupts_between_steps`: `cancelled` turns True after step 2. Expect `Cancelled` raised and the fake recording `_interrupt=True` by step 3.
  - `test_retry_once_when_likeness_low`: scripted likenesses 30 then 55 give 2 pipe calls, result likeness 55, `info["retried"] is True`, and a second seed of seed+1.
  - `test_no_retry_when_likeness_ok`.
  - `test_keeps_better_attempt`: 35 then 20 keeps 35.
  - `test_no_face_in_original_raises_plain_error`.
  - `test_progress_monotonic_and_ends_at_1`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** the engine, `get_engine("sdxl_instantid")` and the MockEngine change. Update `test_mock_engine.py` for `TransformResult`.
- [ ] **Step 4: Run** `pytest -q`. Expected: everything passes (jobs tests may need Task 8's `TransformResult` handling; if so, do Task 8 Step 3's jobs change first within this commit).
- [ ] **Step 5: Commit.**

### Task 8: App wiring — settings, checks, jobs, status

**Files:**
- Modify: `config.py`, `schemas.py`, `jobs.py`, `main.py`, `storage.py` (only if `add_result` lacks likeness), tests `test_config.py`, `test_jobs.py`, `test_api.py`

**Interfaces:**
- Consumes: `TransformResult`, `EngineError`, `models.status`, `MODELS_NOT_READY`, `hardware.probe/advice/seconds_per_image_guess`, `InsightFaceAnalyzer`, `ViTAgeEstimator`, `CombinedEstimator`, `FalconsaiClassifier`.
- Produces:
  - `Settings.engine: Literal["auto", "mock", "sdxl_instantid"] = "auto"` and `resolve_engine(settings, models_ready: bool) -> Literal["mock", "sdxl_instantid"]`.
  - `JobOptions(seed: int | None = Field(None, ge=0, lt=2**31), prompt: PromptOptions = PromptOptions())` with `extra="forbid"`. `POST /api/jobs` validates options with it (422 on unknown keys).
  - `JobStatus.stage: str | None`, taking one of `"Loading the AI models (the first time takes about a minute)…"`, `"Making age {n}…"`, `"Checking the result…"`, `"Trying again for a closer likeness…"`. The engine reports a retry through `progress` plus a `stage` callback; add an optional `stage: Callable[[str], None] | None = None` parameter to `transform` (MockEngine ignores it).
  - `JobQueue.avg_seconds: float | None`, a running average of seconds per image.
  - `/api/status` adds `engine` (resolved), `models_ready`, `models_missing: list[str]`, `hardware` (report dict), `advice: list[str]`, and `seconds_per_image` (`avg_seconds`, falling back to `seconds_per_image_guess`).
  - The result record's `likeness` is filled from `TransformResult.likeness`; settings store `info`.

Rules:
- **Estimator:** when the models are ready, `create_app` builds one shared `InsightFaceAnalyzer` (used by both the estimator and the engine) and a `CombinedEstimator`. It builds them lazily on first upload, not at import. A test-injected `estimator` still wins.
- **Checks:** the real engine gets `Checks(FalconsaiClassifier, CombinedEstimator)`. If either fails to build, it gets `None`, and `judge` then blocks with `checks_missing`, as before.
- **Engine reload:** `current_engine()` reloads when `load_key(settings)` changes. That covers the engine name and low_memory.
- **`PUT /api/settings`:**
  - engine `"sdxl_instantid"` while models are missing → 409 `MODELS_NOT_READY`;
  - `face_restore=True` → 422 `"Face restore is coming in a later update."`;
  - `"auto"` and `"mock"` are always allowed.
- **Jobs:** `_options.pop` moves under `self._lock`. `EngineError` becomes `state="failed"` with its own message. `plain_error` maps any message containing "MPS backend out of memory" or "out of memory" to `OOM`.
- **Safety:** `safety.judge` is called with the result image. It does not reuse the engine's face analysis, so the check stays independent.

- [ ] **Step 1: Failing tests.**
  - `test_resolve_engine_auto`: ready → sdxl_instantid; missing → mock.
  - `test_put_settings_real_engine_refused_without_models`: 409 with the exact message.
  - `test_put_settings_face_restore_refused`.
  - `test_job_options_unknown_key_422`.
  - `test_job_options_seed_range_422`.
  - `test_result_saves_likeness_and_info`: a fake engine returns likeness 71, so the GET session shows the result with likeness 71 and settings containing `strength`.
  - `test_engine_error_message_shown`: a fake engine raises `EngineError("We couldn't find a face…")`, so the job is failed with that exact error.
  - `test_plain_error_mps_oom`: `RuntimeError("MPS backend out of memory (MPS allocated: 30 GB…)")` gives `OOM`.
  - `test_engine_reloads_when_low_memory_changes`: a counting factory sees PUT low_memory then a new job, and `load` is called twice with the second settings `low_memory=True`.
  - `test_status_reports_models_and_hardware`: keys present; `seconds_per_image` is an int > 0.
  - `test_avg_seconds_updates_after_job`.
  - `test_stage_text_during_job`: a fake engine calls `stage("Trying again for a closer likeness…")`, and the status sequence includes it.
  - `test_real_engine_session_without_age_check_refused`: keep phase 1's 409 rule and confirm it still holds.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite** with `pytest -q`. Expected: all pass, with `models` deselected.
- [ ] **Step 5: Commit.**

### Task 9: Frontend for the real engine

**Files:**
- Modify: `frontend/src/api.ts`, `App.tsx`, `components/Banner.tsx`, `pages/Create.tsx`, `pages/Results.tsx`, `pages/Settings.tsx`, `e2e/smoke.spec.ts`; rebuild `frontend/dist/`

**Interfaces:**
- Consumes: the `/api/status` fields, `JobStatus.stage`, `ResultRecord.likeness` and the settings rules from Task 8.

Copy, verbatim:
- Banner, models missing: `"The AI models aren't downloaded yet, so the app is in test mode. Run setup.sh to download them."` Mock engine chosen by the user: keep phase 1's `TEST_MODE_BANNER`. Real engine: no banner.
- Create, under Generate: `"About {m} min per image on this Mac."` (`m = max(1, round(seconds_per_image / 60))`). While running, show `stage` above the progress bar.
- Results:
  - Each image shows a `"Likeness {n}/100"` badge.
  - When n < 40: `"Lower likeness: big age jumps change the face more. Try again with a new seed."`
  - When likeness is null on a real-engine result: `"Likeness couldn't be measured for this image."`
  - The existing honest-limits text gains the 4 spec section 14 lines, shown once under the results row.
- Settings:
  - Engine select with options "Automatic (recommended)" / "Real AI (SDXL + InstantID)" / "Test mode (no AI)". A 409 shows its message inline.
  - "Hardware" section: chip, memory, free disk, graphics acceleration yes/no, and each advice line.
  - Face restore checkbox disabled, labelled `"Face restore — coming in a later update"`.
  - A quality select ("Fast" / "Balanced" / "Best") bound to `quality`.

- [ ] **Step 1: Extend `e2e/smoke.spec.ts`** (mock engine; the server is started with engine `mock` via `AGEMACHINE_HOME` settings). Add:
  - `test("status banner shows test mode")`
  - `test("settings shows hardware and disabled face restore")`: the "Hardware" heading is visible and the face-restore checkbox is disabled
  - `test("create shows time estimate")`: the text matches `/About \d+ min per image/`
- [ ] **Step 2: Run** with `npx playwright test --trace off`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the UI and run `npm run build`.
- [ ] **Step 4: Run Playwright.** Expected: all pass. Run `npx tsc --noEmit`: no errors. Take the ultrawide screenshot at 5120×1440 of Settings and Results (scratchpad only) and look at it.
- [ ] **Step 5: Commit**, including the `dist/`.

### Task 10: Offline check, README, and a real-model run

**Files:**
- Create: `check_offline.sh`, `backend/agemachine/selfcheck.py`
- Modify: `run.sh`, `run.bat`, `README.md`, the design doc (section 6 pose/mask lines and section 11 licence list, to match Decisions 1, 2 and 5)

**Interfaces:**
- Produces: `python -m agemachine.selfcheck [--image PATH] [--age 40] [--steps 8]`. It installs the strict guard first, loads the real engine with the saved settings, and runs one transform on `backend/tests/data/astronaut.png` (current age 50, target 40, seed 1). It runs `safety.judge` and writes the image to a temp dir (not storage). It prints `PASS: one image made offline in {s} s, likeness {n}/100` or `FAIL: {plain reason}` and exits 0 or 1. Any `OfflineViolation` is a FAIL that names the host.

- [ ] **Step 1: Write a failing test** in `test_run.py`, `test_selfcheck_fails_plainly_without_models`: run `python -m agemachine.selfcheck` with an empty models dir. Expect exit 1 and stdout starting `FAIL: The AI models aren't fully downloaded yet.`
- [ ] **Step 2: Run, expect FAIL.** Implement `selfcheck.py` and `check_offline.sh` (it exports the same env as `run.sh` and runs selfcheck). Add `PYTORCH_ENABLE_MPS_FALLBACK=1` to `run.sh` and `run.bat`. Run again: PASS.
- [ ] **Step 3: Download the real models in this container.** Run `./setup.sh` answering Y, with `HF_HUB_DISABLE_XET=1` exported here only, because the container can't reach the xet host. Expected: all 7 entries verified, total ≈ 15–16 GB.
- [ ] **Step 4: Run** `pytest -m models -v`. Expected: `test_real_models.py` passes on CPU.
- [ ] **Step 5: Run** `./check_offline.sh` on CPU at low settings: low_memory on, quality fast, `--steps 8`, 512 px via an env override `AGEMACHINE_SELFCHECK_SIZE=512` read only by selfcheck. Expected: `PASS …`, with no `OfflineViolation`. Look at the output image: it should be a photo of the same astronaut, older, with the background unchanged.
- [ ] **Step 6: (Local only, never committed)** Run selfcheck once with `--image` on one of the user's own photos (the grey-jacket selfie), target 60, then 30. Look at likeness and realism, and record only the numbers and a one-line judgement in the hand-off message.
- [ ] **Step 7: Update the README.**
  - Setup now downloads about 16 GB and shows each licence, with the table copied from `plan_table`.
  - First load takes about a minute; then expect about 1.5–3 min per image on an M1 Max.
  - How to run `check_offline.sh` with Wi-Fi off.
  - The honest limits from spec section 14.
  - New troubleshooting rows: models not fully downloaded, MPS out of memory, slow without the graphics chip.
  - The licence table, including InsightFace's non-commercial terms.
- [ ] **Step 8: Run the full verification.** Run `pytest -q` (all pass) and `npx playwright test --trace off` (all pass). Do a clean-clone `./setup.sh` (answer `n` to the download, so it reports `Models not downloaded; the app will run in test mode` and exits 0), then `run.sh`, then check `/api/status`.
- [ ] **Step 9: Commit and push** to `claude/pensive-volta-0nwrvz`.

---

## After phase 2

Stop. The user runs `./setup.sh` on the Mac (downloads ≈ 16 GB), then `./run.sh`, tries the age slider on their own photo, and runs `./check_offline.sh` once with Wi-Fi off. Phase 3 (timeline, compare, export) starts only after they report back.
