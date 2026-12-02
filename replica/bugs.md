# Bugs

Only reproduced bugs are listed. Severity: S1 data loss, security or core flow blocked · S2 feature broken, no workaround · S3 broken with a workaround, or visibly wrong · S4 cosmetic.

## BUG-1 · S3 · Double click on "Create" makes two projects
- **Steps:** Home → New project → double-click Create.
- **Expected:** one project opens.
- **Actual:** two identical projects appear in Projects.
- **Evidence:** `bughunt.spec.ts` F10/S01 failed with `project-card` count 2 (expected 1).
- **Fix:** the Create handler ignores clicks while one is in progress. Status: **fixed** in 66daaa0.

## BUG-2 · S2 · Double click on "Export" never finishes
- **Steps:** Editor with a clip → Export → double-click Export.
- **Expected:** one export runs and finishes.
- **Actual:** no "Saved" state within 60 s. Two exports start for the same output file and race each other.
- **Evidence:** `bughunt.spec.ts` F01-N timed out waiting for `export-done`; with a single click the same project exports in about 3 s.
- **Fix:** Export ignores clicks while an export is being started. Status: **fixed** in 66daaa0.

## BUG-3 · S3 · Controls without accessible names; timeline not reachable by keyboard
- **Steps:** run axe on the Editor and Export dialog.
- **Expected:** no serious or critical issues.
- **Actual:**
  - 9 inspector sliders had no name (`label`)
  - 13 dropdowns and colour pickers had no name (`select-name`, `label`)
  - the timeline scroller couldn't be focused by keyboard (`scrollable-region-focusable`)
- **Evidence:** the axe output in `bughunt.spec.ts`.
- **Fix:** sliders are named after their field; every dropdown and colour picker has an `aria-label`; the timeline is a focusable, labelled region. Status: **fixed** in 66daaa0.

## BUG-4 · S3 · Text below AA contrast
- **Actual:** white text on the old accent `#7c5cff` was 4.3:1, and faint text `#6b7180` was under 4.5:1.
- **Fix:** accent `#6d4cff` (5.09:1) and faint `#868c99` (5.26:1); `contrast.py` reports 0 failures. Status: **fixed** in the brand commit 57bd9d2.

## Found and fixed earlier, during feature work (kept as regression tests)

| bug | test |
| --- | --- |
| Editor froze on open (selectors returning new arrays) | editor |
| Thumbnails sometimes missing after import (race in media jobs) | editor |
| Canvas drag ignored after typing in the text box (gesture cancelled on blur) | editor |
| Preview drew nothing (two samplers of different types on one texture unit) | all E2E |
| Untagged HD exported with BT.601 colours (preview used BT.709) | phase2 |
| Mono audio 3 dB quieter in export | unit: anim |
| Volume keyframes stepped instead of ramping | unit: anim |
| Assets stuck "processing" when importing several files | phase2 |
| Whisper split characters turned accents into "�" | unit: captions |
| Saving a template turned stickers into slots | phase3 |

## To check (not reproduced)

- Very large imports (hundreds of files) at once: the job queue is bounded, but UI responsiveness hasn't been measured.
- Projects with 1,000+ clips: timeline rendering isn't virtualised.

## BUG-5 (S2): background removal, proxies, reverse and stabilise fail in the installers

- **Found by:** the packaged-app smoke test in the release workflow, which runs the shipped LGPL ffmpeg.
- **Steps:** install a release build, add a clip, then Video → Remove background (or reverse/stabilise a clip, or import 4K, which makes a proxy).
- **Expected:** the working file is made.
- **Actual:** nothing happens and the test times out. `electron/matte.ts` and `electron/media.ts` asked for `libx264` by name, and the LGPL ffmpeg in the installers doesn't include it (GPL). Local tests passed because they used the machine's ffmpeg, which does include x264.
- **Fix:** `electron/encoders.ts` picks the working-file encoder from what actually works: x264, else OpenH264 (shipped), else a hardware H.264 encoder. OpenH264 and hardware encoders get a bitrate sized to the picture. Unit tests in `tests/encoders.test.ts`; the CI packaged test checks the real shipped ffmpeg.
- **Status:** fixed, pending the next CI run for confirmation on the shipped ffmpeg.

## BUG-6 (S1): on Intel Macs, nothing imports

- **Found by:** the founder, on an Intel Mac with the signed CI build.
- **Steps:** install `keepframe-mac-x64`, create a project, import any .mp4 or .mov.
- **Expected:** the clip imports.
- **Actual:** it doesn't import.
- **Cause (confirmed on the founder's Mac, macOS 13.7.8):** `ffprobe` failed with `Library not loaded: /usr/local/opt/libxcb/lib/libxcb.1.dylib … (built for macOS 15.0 which is newer than running OS)`. Two problems: ffmpeg's configure auto-detected Homebrew's libxcb on the Intel runner, and the engines (ffmpeg, ffprobe, whisper-cli, pocketsphinx) were compiled on GitHub's macOS 15 runner with no deployment target, so they were marked as needing that macOS or newer. Electron itself supports older macOS, so the app opened, but macOS refused to start ffprobe. CI never ran the bundled engines inside the Mac app: the packaged-app test was Linux-only.
- **Fix:** ffmpeg is configured with `--disable-autodetect` and only the libraries it needs (zlib for PNG, plus Apple frameworks on Mac). Every engine on every platform is checked to depend only on the operating system (`otool -L` / `ldd` / `objdump`). Windows engines link the C/C++ runtime statically, and OpenMP is off. Linux drops libva, which would stop ffmpeg starting on desktops without it. Every Mac engine is built for macOS 11+ (`MACOSX_DEPLOYMENT_TARGET`), and the build fails if any engine needs a newer macOS (`otool` minos check) or the wrong chip (`lipo`). The app declares macOS 11 as its minimum, and the packaged-app smoke test now also runs on Windows and on the Mac jobs that build for their own chip.
- **Status:** fixed in run 46629411763. Every engine's chip, minimum macOS (11.0) and dependencies (OS only) are checked, and the signed, notarised Intel app passed the packaged-app test (import, preview, background removal, export) on the CI Mac. Waiting for the founder to confirm on their macOS 13.7.8 Intel Mac.

## BUG-7 (S2): the AI eraser doesn't work on Intel Macs

- **Found by:** building caption translation, which uses the same WebAssembly fallback.
- **Steps:** on a computer without the native ONNX runtime (Intel Macs), download the AI eraser, add an AI area and press Process with AI.
- **Expected:** the area is repainted (more slowly than with the native runtime).
- **Actual:** an error, for two reasons:
  1. The app's file server refused the downloaded model, because it sits in the user's `models` folder and only project files were allowed.
  2. onnxruntime-web's default build loads a runtime file (`ort-wasm-simd-threaded.jsep.mjs`) that the app doesn't ship.

  The existing tests ran the WebAssembly path outside the app (vitest), or kept the model inside the projects folder, so neither problem showed.
- **Fix:** the models folder is served to the app window. The app uses onnxruntime-web's plain WebAssembly build (`onnxruntime-web/wasm`), whose files are shipped.
- **Tests:** `e2e/inpaint.spec.ts` runs the eraser with the native runtime switched off (`KEEPFRAME_NO_NATIVE_AI=1`) and the model outside the projects folder, as on an Intel Mac. With only the second fix it still fails, and with both it passes (60 frames in about 4 s with the test model). `e2e/translate.spec.ts` covers the same path for translation.
- **Status:** fixed.

## BUG-8 (S3): renaming a timeline does nothing

- **Found by:** building the media library, which needs a text prompt for bin names.
- **Steps:** in the timeline picker, press ✎ (Rename this timeline).
- **Expected:** a box to type the new name.
- **Actual:** nothing happens. The button used `window.prompt`, which Electron doesn't support (it returns nothing).
- **Fix:** an in-app text prompt (`src/components/Ask.tsx`), used for timeline names, bin names and keywords.
- **Tests:** `e2e/timelines.spec.ts` now renames a timeline; `e2e/library.spec.ts` names a bin and adds keywords through the prompt.
- **Status:** fixed.

## BUG-9 (S2): iPhone clips with spatial audio first can't be exported or captioned

- **Found by:** testing with the user's own iPhone footage (`IMG_3158.mov`).
- **Steps:** import an iPhone video whose first audio track is spatial audio (APAC) and whose second is AAC, put it on the timeline, export (or make captions).
- **Expected:** the export has the clip's sound.
- **Actual:** the audio mix reads the first audio track (`[n:a]`), which ffmpeg can't decode: "Decoding requested, but no decoder found for: none". Reproduced on the user's Mac with the ffmpeg bundled in the installed app.
- **Fix:** at import the first decodable audio track is chosen and remembered (`audioStream`); the mix, preview copy, waveform, reverse, stabilise, denoise and the AI eraser read exactly that track. Files with several audio tracks always get a preview copy (the browser plays the first track).
- **Tests:** `e2e/iphone.spec.ts` builds a file whose first audio track ffmpeg reports as unknown (as it does APAC), imports and exports it, and checks the export has sound. It fails on the old code.
- **Status:** fixed. Clips imported before the fix keep the old track choice until re-imported.

## BUG-10 (S2): an iPhone clip with only spatial audio can't be used

- **Found by:** the user's `IMG_3207.MOV`.
- **Steps:** import a video whose only audio track is spatial audio.
- **Expected:** it imports as a silent clip.
- **Actual:** it counted as having sound, and its preview copy failed (same decoder error), so it couldn't be used.
- **Fix:** a file with no decodable audio track counts as silent and gets a preview copy without sound.
- **Tests:** `e2e/iphone.spec.ts`.
- **Status:** fixed.

## BUG-11 (S3): 4:4:4 H.264 shows black in the preview

- **Found by:** the user's `patty_she_animated.mp4` (H.264 High 4:4:4).
- **Actual:** the app played it directly, but the browser only decodes 8-bit 4:2:0 H.264.
- **Fix:** H.264 that isn't 8-bit 4:2:0 gets a preview copy.
- **Tests:** `e2e/iphone.spec.ts` (a 4:4:4 file gets a preview copy).
- **Status:** fixed.
