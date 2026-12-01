# Deploy: Keepframe desktop

Date: 2026-11-30. Keepframe is a desktop app, so "deploy" means signed installers people download. There is no server, database or web host. A landing page and domain come with `/replica-launch`.

## Preflight

| check | result |
| --- | --- |
| End-to-end tests (`npx playwright test`) | **pass**: 11 suites. `long-sync` (30 min, `LONG=1`) passed earlier; `packaged` is run against a build. |
| Unit tests (`npm test`) | **pass**: 53. `asr-real` (2) is skipped here and runs in the release workflow. |
| Parity (`parity.py`) | **94.3 / 100**, must-haves **28 of 28** |
| Brand sweep (`sweep.py --config replica/brand.json`) | **clean**, exit 0 |
| Production build (`npm run build`) | **pass** |
| Open S1/S2 bugs (`bugs.md`) | **none** (BUG-2 S2 fixed) |
| Contrast (`contrast.py`) | 0 AA failures |
| Favicon, titles, icon | Keepframe's own (`resources/brand`) |
| Store listing (`listing.py`) | n/a for direct download; needed for the mobile stores (`/replica-launch`) |
| Privacy policy / terms | **to do** (`/replica-launch`). The app collects nothing; the policy should say so and list the network calls it makes, both one-time downloads from huggingface.co when the user asks: the optional larger or smaller Whisper models, and the AI eraser model (LaMa, 208 MB). Nothing is uploaded. The standard model ships inside the app, so captions need no network. |
| Account deletion, cookies | n/a: no accounts, no website yet |

## Licensing decision built into the installers

- **ffmpeg** is built **LGPL-only** (`--disable-gpl`), and the build script refuses to continue otherwise.
- **H.264** uses the computer's hardware encoder when one works (VideoToolbox, MediaFoundation, NVENC, QSV, AMF), else **OpenH264** (Cisco, BSD).
- **x264 and x265 (GPL) are not shipped.** So HEVC is available only where a hardware HEVC encoder exists; the export dialog greys it out otherwise.
- `resources/LICENSES/THIRD-PARTY.md` ships inside the app.
- Have a lawyer confirm this setup before you sell. Patent licensing for H.264/HEVC is a separate question from copyright licences: OS encoders and Cisco's OpenH264 binaries carry their own patent terms.

## What was verified in this environment

- `electron-builder --linux dir` produced an unpacked Linux x64 app. The ASAR archive, `resources/bin`, `resources/models` and `LICENSES` are all where the app expects them.
- **`e2e/packaged.spec.ts` passed against that build with `PATH` emptied**, so the app could only use what it ships:
  - it loads from `app://bundle`
  - import worked with the bundled ffprobe and ffmpeg
  - background removal worked, with MediaPipe WebAssembly from the archive and the model from `resources/models`
  - a 480p export finished and passed the output check

  (That local build used this machine's ffmpeg in `resources/bin` for the test only; release builds use the LGPL ffmpeg from the workflow.)

## Captions work offline out of the box

The installers include the quantised Whisper base model (`ggml-base-q5_1.bin`, about 57 MB, MIT). It's the default caption engine, needs no download, and handles 99 languages. The installers grow by that much. The basic engine (pocketsphinx) stays as a last resort; CI showed it's rough on synthetic speech.

The build checks that the model is a real ggml file of the expected size, and that its SHA-256 matches the one pinned in the workflow (`WHISPER_MODEL_SHA256`, `422f1ae4…8898`, 59,707,625 bytes, taken from the first CI download on 2026-12-01). If the file on the model host ever changes, the build fails instead of shipping the new file.

## What runs in CI

`.github/workflows/release.yml` (Actions → **Release** → Run workflow; manual only). For each platform it:

1. builds the engines from pinned sources
2. runs the unit tests and the real-speech tests
3. packages the app, then signs it where a certificate is set
4. runs the packaged-app smoke test (Linux)
5. uploads the installers

### Results (run 46606182846, 2026-12-01)

| job | result |
| --- | --- |
| Linux x64 | **pass**: AppImage + .deb; the packaged-app test passed with the shipped LGPL ffmpeg (import, preview, background removal, export) |
| Linux arm64 | **pass**: AppImage + .deb, packaged-app test passed |
| Windows x64 | **pass**: NSIS installer, **unsigned** (no Windows certificate yet) |
| macOS x64 (Intel) | **pass**: **signed with Developer ID and notarised by Apple**. Whisper runs on the CPU here (Metal is off for Intel Macs) and transcribes in seconds |
| macOS arm64 | GitHub had no Apple Silicon runner capacity and cancelled the job four times. **Built with the cross-build option in run 46617609566: engines checked arm64, app signed with Developer ID and notarised by Apple.** Not yet opened on an Apple Silicon Mac. |

Run 46617609566 (Apple Silicon cross-built on Intel): Windows, Linux arm64, macOS x64 and macOS arm64 passed. Linux x64 failed on a temporary GitHub download error (status 618) for the AppImage tool. Packaging now retries those download errors, up to 3 times.

**If Apple Silicon runners stay unavailable:** run the workflow with **"Build the Apple Silicon Mac app on the Intel Mac runner"** ticked. The Intel runner then cross-compiles every engine for arm64, checks each one is arm64 (`lipo`) and LGPL (from ffmpeg's build config), and signs and notarises the app. Its speech test is skipped because an Intel machine can't run arm64 code, and the run shows a warning saying so. **Before shipping that build, open it on an Apple Silicon Mac and make captions and an export.**

### Run 46629411763 (2026-12-01): all five green

| job | engines | finished-app test | signing |
| --- | --- | --- | --- |
| Linux x64 | OS-only dependencies | pass | n/a |
| Linux arm64 | OS-only dependencies | pass | n/a |
| Windows x64 | OS-only, static runtime | **pass (first time)** | signed with whatever is in `WIN_CERT_*` |
| macOS x64 | x86_64, macOS 11+, OS-only | **pass (first time)**, speech test pass | Developer ID, notarised |
| macOS arm64 | arm64 (cross-built), macOS 11+, OS-only | not run (built on Intel) | Developer ID, notarised |

### Bugs CI and the founder found that local tests couldn't

- **BUG-5:** working files asked for x264, which the LGPL ffmpeg doesn't have. Background removal, proxies and reverse/stabilise would have failed in every installer.
- **Wrong-chip installers:** each Linux and Mac job also built the other chip's installer, with no engines inside it. Each job now builds one chip only, and packaging refuses to run without the engines and the Whisper model.
- **BUG-6, Macs on older macOS:** engines required macOS 15 and linked Homebrew's libxcb from the build machine, so nothing imported on a macOS 13 Intel Mac. Now built for macOS 11+, with only the libraries we name, and checked on every platform.
- **Intel Macs:** Whisper on Metal looped for 170 s on a 3 s clip and returned garbage. Fixed by building it without Metal for x64.

## Your steps

| # | step | cost |
| --- | --- | --- |
| 1 | Apple Developer Program, then a "Developer ID Application" certificate. Export it as .p12 and base64 it. **Done**: signing and notarisation work. | $99/year |
| 2 | Repository secrets: `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` (appleid.apple.com → App-Specific Passwords), `APPLE_TEAM_ID` | – |
| 3 | A Windows code-signing certificate (OV or EV, or Azure Trusted Signing). Set `WIN_CERT_PFX_BASE64` and `WIN_CERT_PASSWORD`. Without it, Windows SmartScreen warns on install. | ~$100–400/year |
| 4 | Actions → Release → Run workflow, with draft_release ticked | free minutes, then Actions billing |
| 5 | Install each installer on a real Mac (Apple Silicon and Intel) and a real Windows PC. Run the manual list in `test-plan.md`: real speech, hardware export, a real person with background removal. | – |
| 6 | Publish the draft release, or host the files on your website from `/replica-launch` | – |

Never paste certificates or passwords into chat. They go into GitHub → Settings → Secrets only.

## First week: what to watch

- **Crash reports:** there's no telemetry, by design ("private by default"). Add an **opt-in** crash reporter if you want reports (Electron `crashReporter` to Sentry or a self-hosted endpoint), and say so in the privacy policy.
- **Install problems:** Gatekeeper and SmartScreen warnings mean signing or notarisation is missing.
- **Exports:** watch for "the export came out black/silent" errors, which come from the output check. They point to a GPU encoder problem on specific machines; the software fallback should cover it.
- **Whisper model downloads** (only for the optional extra sizes) failing behind corporate proxies: the app shows the error, and the built-in Whisper model works offline.

## Mobile (iOS and Android)

The app is in `mobile/`: Expo SDK 58, sharing `app/shared` with the desktop. Details are in `mobile/README.md`.

| check | result |
| --- | --- |
| Typecheck (`npm run typecheck`) | **pass** |
| Unit tests (`npm test`) | **pass**: 3 (render plan: sizes, timing, speed, sound order, what's desktop-only) |
| UI end to end (`npm run e2e`, web build at iPhone 13 size) | **pass**: 2. Create (double tap makes one), import a video and a photo, scrub, split, delete, undo/redo, speed, a title with emoji, canvas shape, trim by dragging a handle (one undo step), reload keeps everything. |
| Brand sweep | **clean** |
| Native export (Swift / Kotlin) | **not compiled or run.** There's no Xcode here, and the Android SDK download is blocked. |
| Real phones | **not tested** |

What this leaves untested: anything native. That covers import from the real photo library, playback on a phone, the exporters, saving to Photos, and share. The web build runs the same screens through react-native-web, so the layout and the edit logic are covered, but the native parts are not.

### Your steps for the stores

| # | step | cost |
| --- | --- | --- |
| 1 | An Expo account, then in `mobile/`: `npx eas login`, `npx eas init` (fills in the project id) | free tier |
| 2 | `npx eas build --profile development --platform ios` and `android`. Install them on your phones and run the manual checks below. **Fix what the first native build reports** (most likely in the two exporters). | free tier minutes |
| 3 | Apple Developer Program (the same account as the Mac app). EAS creates the certificates and profiles when you sign in during the build. | $99/year (shared) |
| 4 | Google Play Console | $25 once |
| 5 | `npx eas build --profile production --platform all`, then `npx eas submit -p ios` (TestFlight) and `-p android` (internal testing) | – |
| 6 | Store listing, screenshots and privacy answers from `/replica-launch`. Both stores ask about data collection: the app collects nothing and has no network calls. | – |

Manual checks on a phone:
- Import a long 4K HDR video from the camera roll.
- Export 1080p: check that the text is in the right place, a sped-up voice keeps its pitch, music fades, and the length is right.
- Save the export to Photos, and share it.
- Kill the app mid-edit and reopen it.
- Delete a project.
