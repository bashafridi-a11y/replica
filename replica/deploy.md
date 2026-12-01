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
| Privacy policy / terms | **to do** (`/replica-launch`). The app collects nothing; the policy should say so and list the one network call it makes: downloading the optional larger or smaller Whisper models from huggingface.co. The standard model ships inside the app, so captions need no network. |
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

`.github/workflows/release.yml` (Actions → **Release** → Run workflow; manual only):

1. On macOS arm64 and x64, Windows x64, and Linux x64 and arm64, `scripts/ci/build-engines.sh` builds pinned versions of OpenH264 2.5.0, LGPL ffmpeg 7.1, whisper.cpp v1.7.4 and pocketsphinx v5.0.3 (with its en-US model).
2. Unit tests, then **`tests/asr-real.test.ts` on macOS and Linux**. It runs pocketsphinx and Whisper (tiny model) on espeak-ng speech, including a French sentence with accents. **This is the first real check of captions on actual speech.**
3. `electron-builder` makes a DMG and ZIP (mac), an NSIS installer (Windows), and an AppImage and .deb (Linux). They're signed and notarised when the secrets below are set; unsigned otherwise.
4. The packaged app smoke test runs on Linux.
5. The installers are uploaded as artifacts. If you tick "draft_release", a **draft** GitHub release is created, which you publish yourself.

**Not verified:** the workflow itself has never run. This environment can't run GitHub Actions, macOS or Windows. Expect the first run to need fixes:
- the Windows ffmpeg build through MSYS2 is the most likely step to fail
- Windows on ARM needs a `windows-11-arm` runner on your account (left as a comment in the matrix)

## Your steps

| # | step | cost |
| --- | --- | --- |
| 1 | Apple Developer Program, then a "Developer ID Application" certificate. Export it as .p12 and base64 it. | $99/year |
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
