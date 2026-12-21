# Age Machine — Design

Date: 2026-12-21
Status: awaiting approval
Source spec: the user's "Age Machine" prompt (uploaded 2026-12-21), summarised below.

## 1. Intent

A private app that runs on one person's own Mac. It takes one photo of them and shows them as an adult at any age from 18 to 60, plus weight and body-shape variations. It must still clearly be them. Their photos never leave the computer. After a one-time setup it works with Wi-Fi off.

Who it is for: the owner only (or people who agreed), for curiosity and fun. There is no sharing, no accounts and no cloud.

## 2. Goals, non-goals, anti-goals

**Goals**
- Upload a photo (JPG/PNG/HEIC/WebP, drag-drop, file picker or webcam) and get a photo check: face or body shot, size, blur, more than one person, head turn, and estimated age.
- Modes: age slider, life timeline, before/after compare, weight change (5 steps, two-way), morph slideshow.
- Toggles for face, hair, body, posture and clothing, with body-shape sliders that all default to "natural for age".
- A gallery with history, regenerate (new seed), delete, export (PNG, zip, collage) and "delete all".
- 100 % offline at runtime, enforced in code rather than just promised.

**Non-goals**
- Cloud models, API keys, accounts, sync, analytics or update checks.
- Production-grade AI video (a stretch goal only, after phase 6).
- Support for NVIDIA or Windows as a tested target (`run.bat` is provided but untested).

**Anti-goals (the build has failed if any of these happen, even if it "works")**
- Any image that looks under 18 is generated, shown or saved. Any image that is nude or revealing is saved.
- Any network call happens while the app runs.
- The result no longer looks like the user, and the app hides it. The likeness score must always be shown.
- The safety checks can be turned off in Settings. They are always on and are not settings.

## 3. Constraints

- **Hardware**: Mac Studio, Apple M1 Max (10 CPU / 24 GPU cores), 32 GB unified memory, macOS, 5120×1440 ultrawide display. No CUDA: everything runs on PyTorch MPS (Metal), with CPU fallbacks.
- **Expected speed (engine A, ~1024 px, 25–30 steps)**: about 1.5–3 min per image, and about 15–25 min for an 8-image timeline. Low-memory mode is slower.
- **Build environment**: the code is written in a cloud container with no GPU and no access to Hugging Face. Everything except real generation is built and tested there against a **mock engine**. Real-model setup and the offline test run on the user's Mac.
- The user is not a programmer. Setup and running must be one command each, and errors must be in plain language.

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | SDXL photoreal checkpoint + InstantID (identity) + ControlNet OpenPose (pose), img2img + inpainting | The best realism and likeness that runs acceptably on an M1 Max. About 15–20 GB to download. 1.5–3 min per image. |
| B | SD 1.5 + IP-Adapter-FaceID | 3–4× faster and ~6 GB, but softer, more "AI-looking" skin, which is what this app is about. Possible later "fast preview" engine. |
| C | FLUX.1 Kontext / Qwen-Image-Edit, quantised | Strongest identity keeping, but 5–10 min per image on 32 GB. Possible later "max quality" engine. |
| — | SAM / StyleGAN face-ageing research models | Fast, good on cropped faces, but depend on NVIDIA-only code, ignore hair and body, and use a non-commercial StyleGAN licence. Not built. |

**The user picked A.** The engine sits behind one interface so B or C can be added later.

## 5. Architecture

```
age-machine/
  run.sh / run.bat          start the app (opens http://127.0.0.1:8765)
  setup.sh / setup.bat      one-time install + model download (the only online step)
  check_offline.sh          blocks the network, starts the app, generates 1 image
  README.md                 setup steps for a non-programmer
  backend/
    agemachine/
      offline.py            sets offline env vars + socket guard (imported first)
      main.py               FastAPI app, serves built frontend, 127.0.0.1 only
      config.py             settings file (~/AgeMachine/settings.json)
      storage.py            SQLite + files under ~/AgeMachine/
      imaging.py            load (incl. HEIC), EXIF strip, orientation, resize/pad, restore size
      photo_check.py        face/body detection, blur, size, people count, head yaw
      age_gate.py           age estimation + under-18 refusal rules
      safety.py             NSFW classifier + output age check → allow/block + reason
      prompts.py            prompt builder (bands, toggles, weight, body sliders)
      jobs.py               single-worker job queue, progress, ETA, cancel
      engine/
        base.py             AgeTransformer interface
        mock.py             fast fake engine for tests/dev (draws visible changes)
        sdxl_instantid.py   engine A
        restore.py          optional face restore
      hardware.py           hardware report + recommendations
      export.py             zip, collage, morph video (ffmpeg via imageio-ffmpeg)
    tests/                  pytest; never loads real models
    requirements.txt        pinned
  frontend/                 React + Vite + Tailwind (TypeScript)
    dist/                   built output, committed so running needs no Node
  models/                   downloaded weights (git-ignored)
```

**Engine interface**

```python
class AgeTransformer(Protocol):
    def load(self, settings) -> None
    def transform(self, image: PIL.Image, request: TransformRequest,
                  progress: Callable[[float], None]) -> PIL.Image
    def unload(self) -> None
```

`TransformRequest` holds: current age, target age, gender presentation, toggles, body type, weight step, body sliders, baldness strength, seed, quality preset and shot type. Engines are picked by name in Settings: `sdxl_instantid` or `mock`.

## 6. The image pipeline (engine A)

1. **Import**: decode, apply EXIF orientation, then strip all EXIF/GPS/XMP before anything is stored. The stored original is the stripped copy.
2. **Analyse**: InsightFace (antelopev2) for face box, keypoints, ArcFace embedding, yaw and age. MediaPipe Pose and Selfie-segmentation for shot type (face close-up / half body / full body), person mask and people count.
3. **Prepare**: scale so the long side is about 1024 px (768 in low-memory mode), in multiples of 8. Remember the original size.
4. **Generate**: StableDiffusionXL InstantID **inpaint/img2img** pipeline, with:
   - **Base**: RealVisXL V5.0, a photoreal SDXL fine-tune under OpenRAIL++-M. Fallback: SDXL base 1.0.
   - **Identity**: the InstantID IP-adapter (face embedding) and IdentityNet ControlNet (face keypoints).
   - **Pose**: for half/full-body shots only, xinsir ControlNet OpenPose SDXL, fed by the controlnet_aux OpenPose detector, combined as a multi-ControlNet.
   - **Mask**: the person mask, dilated. It is bigger for weight or body changes so the silhouette can change. Pixels outside it are pasted back from the original with a soft edge. This keeps the background, camera angle and lighting fixed.
   - **Strength**: from about 0.35 for small age gaps up to about 0.7 for large gaps or weight changes. Identity weight goes up as strength goes up.
5. **Check**: ArcFace cosine similarity is shown as a 0–100 likeness score. If it falls below a threshold, retry once automatically with stronger identity weight and a new seed.
6. **Safety** (always on, cannot be disabled):
   - NSFW classifier (Falconsai `nsfw_image_detection`, Apache-2.0), tuned so short sleeves, shorts and gym wear pass.
   - Output age estimate. If the result looks under 18, block it.
   - A blocked result is never written to disk. The user sees the plain reason and a "Try again with new seed" button.
7. **Restore** (optional toggle): face restore (GFPGAN v1.4, Apache-2.0) on the face crop, blended back.
8. **Finish**: resize back to the original size and aspect ratio. Save it with its settings, seed, likeness score and timestamp.

The model stays loaded between images. A timeline runs as one job with per-image progress, an ETA from a running average, and cancel.

**Low-memory mode** uses 768 px, attention slicing, VAE tiling and fewer steps. It unloads the pose ControlNet when it isn't needed.

## 7. Age and safety rules

- Entered current age below 18 → refuse.
- Estimated photo age below 18 → refuse with an explanation. The estimate combines two estimators (InsightFace and a ViT age classifier), and either one counting as "under 18" refuses. This errs on the side of safety. The app says plainly that young-looking adults close to 18 may be refused. It never offers an override.
- Target age is always clamped to 18–60 in the UI, the API and the engine. Below 18 is a validation error, not a clamp in the API.
- Timeline ages are 18, 20, 25, 30, 35, 40, 50, 60, skipping any within 2 years of the current age.
- Every prompt includes "adult, fully clothed, everyday clothing, non-revealing". The negative list always includes child, teen, teenager, underage, minor, nude, nudity, revealing clothing, cartoonish, plastic skin, different person, extra fingers, changed background.
- An upload screen reminder reads: "Use photos of yourself, or of people who agreed."

## 8. Prompt builder

Prompts are made from a pure-function template system, which is unit-tested:
- **Age bands**: 18–25, 26–39, 40–49, 50–60, each with a face, hair and skin vocabulary scaled by the gap between current and target age.
- **Face, hair, body, posture and clothing toggles** add or remove clauses. Baldness strength (0–1) is mapped to clause weight, and applies only when hair ageing is on.
- **Weight steps**: very skinny / slim / average / chubby / very chubby / keep current. These are whole-body clauses (face, neck, arms, belly, legs). Two-way mode picks the direction from the user's choice.
- **Body sliders** (face shape, chest, waist and belly, hips and thighs, arms, overall figure): less / natural for age / more, worded by gender presentation (man / woman / other → "person"). "Overall figure" moves the others together.
- **Clothing**: "keep original clothing" by default. "Dress to match the age" swaps in age-appropriate everyday clothing.

## 9. Screens (dark UI, laid out for a 5120×1440 ultrawide but responsive)

1. **New**: drop zone, webcam, current age, gender presentation, the photo-check card (warnings are shown but you can still continue; refusals block), and the consent reminder.
2. **Create**: mode tabs (Slider / Timeline / Weight / Morph); age slider; weight slider; toggles; body-type choice; body sliders; baldness strength; a Generate button with a time estimate; progress bar with ETA and cancel.
3. **Results**: images in one row with age labels, the likeness score on each, a draggable before/after split, regenerate, export (PNG / zip / collage), and blocked-result messages.
4. **Gallery**: past sessions; open, compare, delete, export.
5. **Settings**: engine, quality vs speed, low-memory mode, storage folder, default toggles, a hardware report, and "Delete all my photos" (with confirmation; removes files and database rows).

All fonts are system fonts. Icons are bundled SVGs. There are no CDN requests.

## 10. Offline enforcement

- `offline.py` runs before any ML import. It sets HF_HUB_OFFLINE, TRANSFORMERS_OFFLINE, HF_DATASETS_OFFLINE, HF_HUB_DISABLE_TELEMETRY, DO_NOT_TRACK, and points every cache at `models/`.
- **Socket guard**: at runtime, a patched `socket.connect` refuses any non-loopback address and logs it. A leak is an error, not silent.
- Uvicorn binds to 127.0.0.1 only.
- `check_offline.sh` starts the app with the guard in strict mode, runs one real generation, and reports pass or fail. The user also runs it once with Wi-Fi off (phase 6).

## 11. Setup

- `setup.sh` checks macOS, the Apple Silicon chip and free disk space. It installs `uv` if missing, makes a Python 3.11 venv, and installs the pinned requirements.
- It prints the **total download size and each model's licence**, asks Y/N, then downloads only from official Hugging Face or GitHub sources into `models/`, verifying each file.
- **Licences, all fine for personal use** (to be re-verified when writing setup):
  - RealVisXL: OpenRAIL++-M
  - InstantID: Apache-2.0 code and weights
  - InsightFace antelopev2: **non-commercial research only**
  - xinsir OpenPose ControlNet: Apache-2.0
  - Annotators: OpenRAIL
  - Falconsai NSFW: Apache-2.0
  - ViT age classifier: per its model card
  - GFPGAN: Apache-2.0
  - MediaPipe: Apache-2.0
- Rough total download size: 15–20 GB.

## 12. Testing

- **pytest**, with no real models: storage, delete-all, EXIF strip, HEIC load, resize/restore-size, photo-check maths (blur, size), age-gate rules, timeline-age selection, prompt builder, safety decision logic (fed fake classifier scores), socket guard, job queue, and the API end-to-end with the mock engine.
- **Playwright** smoke test of the UI against the mock engine: upload → create → results → gallery → delete all.
- Real-engine checks run on the user's Mac via `check_offline.sh` and a short manual checklist.

## 13. Phases (stop after each for the user to try)

1. Skeleton, upload, photo check, gallery storage (mock engine).
2. Hardware check, setup script, engine A, age slider end to end, offline check.
3. Timeline, compare view, export.
4. Weight mode, body / posture / clothing controls, prompt tuning.
5. Morph slideshow (crossfade MP4/GIF via bundled ffmpeg).
6. Final Wi-Fi-off test and speed tuning on the M1 Max.

## 14. Honest limits, shown in the app

- Large age jumps, especially 40+ years, and big weight changes lose some likeness. The score shows it.
- Making someone look much younger than they are (for example 60 → 18) is weakest.
- Small (<512 px), blurry or strongly turned faces give poor results and are warned about.
- Full-body edits can change clothes details. Hands and feet can show artefacts.

## 15. Builder's calls (decided by Claude, open to correction)

- The code lives in `age-machine/` inside this repository, on branch `claude/pensive-volta-0nwrvz`. The repo already holds a different project.
- The built frontend is committed, so running needs only Python, and Node is only needed for development.
- Port 8765.
- Engine specifics: RealVisXL as base, GFPGAN for restore, Falconsai for NSFW, two age estimators.
- The ultrawide-first layout.
- The likeness threshold and strength values are tuned in phase 4.
