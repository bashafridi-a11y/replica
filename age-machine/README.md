# Age Machine

Age Machine shows you, from one photo, how you might look as an adult at any age from 18 to 60. Later phases add weight and body-shape changes.

It runs **only on your own computer**. Your photos never leave it. After a one-time setup it works with Wi-Fi turned off, and it refuses to make any internet connection while it runs.

> **Current stage: phase 1 (test mode).** You can upload a photo, get a photo check, make a test result, browse the gallery and delete everything. The real AI image engine, the age check and the safety check arrive in phase 2. Until then, results are just a tinted copy of your photo labelled "MOCK", and a yellow banner reminds you of that.

## What you need

- A Mac with Apple Silicon (M1 or newer). Age Machine is built and tuned for an M1 Max with 32 GB of memory.
- About 30 GB of free disk space. Phase 2 downloads about 20 GB of AI models.
- An internet connection **only during setup**.

## Set it up (once)

1. Open the **Terminal** app.
2. Go to the Age Machine folder. Type `cd ` (with a space), drag the `age-machine` folder onto the Terminal window, and press Return.
3. Type this and press Return:

   ```bash
   ./setup.sh
   ```

   If it asks to install **uv** (a small tool that installs the right version of Python), answer `y`. Setup takes a few minutes and ends with **"Setup done."**

## Start it

In the same folder:

```bash
./run.sh
```

Your browser opens **http://127.0.0.1:8765**. To stop Age Machine, go back to Terminal and press **Ctrl + C**.

## Using it

1. **New**: drop in a photo (JPG, PNG, HEIC or WebP), or use the webcam. Enter your age now and pick Man / Woman / Other, then click **Check photo**.
   - The check tells you whether it's a face close-up, a half-body or a full-body photo.
   - It warns you if the photo is small or blurry, has more than one person, or your face is turned away. You can still continue.
   - It refuses photos with no face, and anyone under 18.
2. **Create**: pick a target age from 18 to 60 and click **Generate**. A progress bar shows the time left, and you can cancel.
3. **Results**: see the original next to the result. You can save a PNG, regenerate with a new random seed, or delete a result.
4. **Gallery**: every photo you've used, with its results. You can open or delete each one.
5. **Settings**: storage folder, low-memory mode, and **Delete all my photos**.

Please only use photos of yourself, or of people who agreed.

## Where your photos are kept

Everything is in the **AgeMachine** folder in your home folder (`~/AgeMachine`), unless you pick another folder in Settings:

- `agemachine.db`: the history (ages, settings, dates).
- `sessions/…/original.png`: your photos, saved **without** location or camera data.
- `sessions/…/results/…png`: the results.

**Delete all my photos** (in Settings) really deletes every file and every history row.

## Privacy

- No accounts, no cloud, no analytics, no update checks.
- The server only listens on your own computer (127.0.0.1). Other devices on your network can't reach it.
- While running, Age Machine blocks every outgoing internet connection, including its own.
- Location (GPS) and camera data are removed from photos when you import them.

## If something goes wrong

| You see | What to do |
|---|---|
| "Run ./setup.sh first." | Run `./setup.sh` once, then `./run.sh`. |
| "Age Machine already seems to be running." | It's already open: go to http://127.0.0.1:8765, or close the other Terminal window first. |
| "Age Machine isn't running." (in the browser) | Start it again with `./run.sh`. |
| "We couldn't find a face in this photo." | Use a clearer photo where your face is visible and not covered (sunglasses make this harder). |
| "Your disk is full." | Free some space, then try again. |
| "Age Machine can't write to …" | Pick another storage folder in Settings. |
| "Your Mac ran out of memory." | Turn on **Low memory mode** in Settings and close other big apps. |

## Licences

| Part | Licence | Personal use |
|---|---|---|
| Age Machine code | private, yours | yes |
| MediaPipe (face/pose detection, models bundled) | Apache-2.0 | yes |
| FastAPI, Pillow, OpenCV, NumPy, React, Tailwind, Vite | MIT / BSD / Apache-2.0 / HPND | yes |
| pillow-heif (HEIC photos) | BSD-3-Clause (bundles libheif, LGPL) | yes |

Phase 2 adds the AI models and their licences to this table. **InsightFace's face models are licensed for non-commercial use only**, which is fine for a private app.

Windows: `setup.bat` and `run.bat` are included but **untested**.

## For developers

```bash
uv pip install --python .venv/bin/python -r requirements-dev.txt
.venv/bin/pytest                               # backend tests (no AI models needed)
cd frontend && npm ci && npm run build && npx playwright test --trace off
```
