# Architecture: Reelwright (a rebuild of CapCut desktop's core editing features)

"Reelwright" is a working codename. The real name gets picked in `/replica-brand`.

Phase 1 scope (from `recon.md`): flows F01 (cut a video), F02 (text only; auto captions are phase 3), F03 (music), F09 (export), F10 (reopen a draft). Screens S01–S03, S05–S08 (text only), S12 and S13. Every `must` row in `features.csv`.

## Stack

This is a desktop editor that works on local files, so the web-SaaS defaults (Postgres, hosting, email) don't apply in phase 1. Accounts and payments come in when Pro is sold (see Later).

| layer | choice | why |
| --- | --- | --- |
| shell | Electron 33 + TypeScript | One codebase for Windows and macOS. Ships Chromium with H.264/AAC decode, so `<video>` previews most phone footage with no extra work |
| UI | React 18 + Zustand (+ Immer) | Small, fast state store. Immer gives cheap immutable snapshots, which makes undo/redo trivial |
| styling | plain CSS with design tokens (`src/styles/tokens.css`) | No build plugin. The tokens get rebranded later |
| bundler | Vite (renderer), tsc (main/preload) | Boring and quick |
| media engine | ffmpeg + ffprobe (bundled per platform at packaging time; `FFMPEG_PATH` or the system copy in dev) | Probing, proxies, filmstrips, waveforms and the export render. It handles every codec, and hardware encoders come later |
| preview | Canvas 2D compositor driven by pooled `<video>`/`<audio>` elements | Good enough for 1080p with a handful of tracks. The geometry is shared with export (see below). A WebGL/WebGPU compositor replaces it in phase 2 |
| export | an ffmpeg `filter_complex` built from the project by a pure function | Native speed, frame-accurate trims. No per-frame IPC |
| storage | a JSON project file per draft plus a per-project cache folder | Local-first, like the original. Atomic writes (tmp + rename) and a `.bak` copy for crash recovery |
| tests | Vitest (pure logic + real ffmpeg export), Playwright `_electron` (E2E under Xvfb) | |
| packaging | electron-builder (later, in `/replica-deploy`) | |

## Schema

There is no database. The project file is the schema. It is versioned (`version: 1`) and validated on load. The canonical types are in `app/shared/types.ts`.

```
Project   { version, id, name, createdAt, updatedAt,
            canvas: { width, height, fps, background },
            assets: MediaAsset[], tracks: Track[] }
MediaAsset{ id, kind: video|image|audio, path, name, durationMs, width, height,
            fps, hasAudio, hasVideo, codec, proxyPath?, filmstripPath?, waveformPath?,
            status: ok|offline|processing }
Track     { id, kind: main|video|audio|text, locked, muted, hidden, clips: Clip[] }
            order: tracks[0] is drawn at the bottom. The main track is always present
Clip      { id, assetId?, kind: media|text, startMs, durationMs, inMs,
            volume (0..2), fadeInMs, fadeOutMs, linkId?,
            transform { x, y, scale, rotation, flipH, flipV },
            crop { l, t, r, b } (fractions), opacity,
            text?: TextStyle }
TextStyle { content, fontFamily, fontSize, color, strokeColor, strokeWidth,
            shadow, background, align, bold, italic }
```

Invariants, enforced in `shared/timeline.ts` rather than in the UI:
- **Main track is magnetic.** Its clips are contiguous from 0, so deleting or moving a clip ripples the rest.
- **No overlaps** on any track. A drop that would overlap moves to the nearest free slot, or onto a new track.
- `inMs + durationMs <= asset.durationMs` for video and audio. Images can run any length.
- Every edit is a pure function `(project, args) => project` and goes through `store.commit()`, which pushes an undo snapshot.

Where files live: `<userData>/projects/<id>/project.json` and `<userData>/projects/<id>/cache/` (proxies, filmstrips, waveforms, text PNGs for export).

## API (IPC between renderer and main)

All calls go through `contextBridge` as `window.api.*`, which is the only surface the renderer gets. `nodeIntegration` is off and `contextIsolation` is on.

| channel | does | input | output | flow |
| --- | --- | --- | --- | --- |
| `projects:list` | gallery data | — | `ProjectSummary[]` | F10 |
| `projects:create` | new draft | `{ name, width, height, fps }` | `Project` | F01 |
| `projects:load` | open a draft (falls back to `.bak`) | `id` | `Project` | F10 |
| `projects:save` | atomic write | `Project` | `ok` | autosave |
| `projects:delete` / `projects:rename` | gallery actions | `id`, `name` | `ok` | S01 |
| `media:pick` | native file dialog | — | `string[]` | F01 |
| `media:import` | probe, then queue filmstrip/waveform/proxy jobs | `{ projectId, paths }` | `MediaAsset[]` | F01 |
| `media:relink` | point an offline asset at a new path | `{ projectId, assetId, path }` | `MediaAsset` | F10 |
| `media:check` | mark missing files offline | `Project` | `assetId[]` | F10 |
| event `media:updated` | a background job finished | — | `MediaAsset` | F01 |
| `export:pick` | save dialog | default name | `string?` | F09 |
| `export:start` | build the graph and run ffmpeg | `{ project, outPath, settings, textLayers }` | `jobId` | F09 |
| `export:cancel` | kill the job | `jobId` | `ok` | F09 |
| event `export:progress` | progress %, done or error | — | `{ jobId, progress, status, error? }` | F09 |
| `shell:reveal` | show the file in Finder/Explorer | `path` | — | F09 |

Media is served to the renderer through a `media://` protocol with HTTP range support, so `<video>` can seek. Only files that belong to an asset in an open project are served. That rule is enforced in main.

Jobs (main process, in-memory queue with concurrency 2): `probe`, `filmstrip` (one 160px-wide frame per second, tiled into a sprite), `waveform` (mono peaks at 100/s, saved as JSON), and `proxy`. The proxy job only runs when the source codec isn't one Chromium can play (HEVC, ProRes, VP9 on some builds) or the source is over 1920px. It writes 1280px H.264 CRF 23.

## The parts that bite

- **Preview ≠ export.** The single biggest risk. `shared/layout.ts` computes every clip's on-canvas rect, rotation and crop once, and both the canvas compositor and the ffmpeg graph builder use it. Text is rasterised by the renderer's own canvas code into PNGs, which ffmpeg then overlays, so fonts match exactly.
- **Timebase.** Everything is stored in integer milliseconds and frames are snapped at export (`trim=start=…:duration=…`, `setpts=PTS-STARTPTS`). Variable-frame-rate phone footage gets `fps=` normalised in the graph.
- **`<video>` sync drift** across several clips in preview. A master clock (`performance.now()`) drives playback, and each element gets re-seeked when it drifts more than 80ms. Paused scrubbing seeks directly.
- **Large files.** Never read media into memory. Range-served, with a stream-based waveform.
- **Codecs.** HEVC/ProRes previews go through proxies, but export always reads the original.
- **Crash safety.** Autosave 800ms after the last commit, written atomically, plus a `.bak` of the previous good save.
- **Offline media.** Assets whose file is missing show red clips and a relink action. Export refuses to run, with a clear list of what's missing.
- **Licensing.** Only bundle LGPL ffmpeg builds (no `--enable-gpl` x264 in a closed product). Or ship with OpenH264 and the platform hardware encoders, `h264_videotoolbox` and `h264_mf`. Decide before selling; this is noted for `/replica-deploy`.
- **Security.** Renderer sandboxed, strict CSP, the `media://` allow-list, no remote content.

## Build order

1. **Vertical slice.** Gallery (S01) → new 9:16 project (S02) → import (S03) → drag to the main track (S07) → preview (S05) → export an MP4 (S12). Uses `projects:*`, `media:import`, `export:*`.
2. **Must-haves.**
   - Timeline: trim, split, delete/duplicate/copy-paste, snapping, zoom, ripple, undo/redo, track lock/mute/hide, linked audio, shortcuts.
   - Media: overlay and audio tracks, filmstrips and waveforms, proxies, relink.
   - Inspector (S06): transform, crop, flip, rotate, opacity, volume, fades.
   - Text (S08).
   - Export progress with cancel. No watermark, ever.
3. **Should-haves, phase 2.** Keyframes, speed, transitions, effects, colour, masks, chroma, 4K/HEVC export, hardware encoding.
4. **Fixes from `/replica-entrepreneur`.** Not run yet. Run it before phase 2 to decide priorities.

## Phase 2 (built): one renderer for preview and export

Phase 1's Canvas-2D preview and ffmpeg-filter export couldn't stay identical once keyframes, masks, chroma, blend modes and transitions arrived. Phase 2 replaced both with a single path:

- **`shared/frame.ts` → `describeFrame(project, t)`.** A pure description of every layer at time t: source file (original or variant) and source time, position, scale, rotation, opacity (keyframes and animations resolved), crop, colour, filter, LUT, mask, chroma and blend. It also lists transitions (both sides plus progress) and effect passes.
- **`src/lib/gl/compositor.ts` (WebGL2).** Draws a `FrameDesc`, using premultiplied RGBA framebuffers ping-ponged per layer. Shaders: a layer shader (colour, filter look, 3D LUT, chroma key, masks), a blend shader with 9 modes, 14 transitions and 14 effects.
- **Preview.** Pooled `<video>`/`<img>` elements feed the compositor as textures. Sound plays through separate `<audio>` elements (playbackRate, preservesPitch, Web Audio gain up to 200%).
- **Export.** For frame n, main decodes the exact source frame each layer needs (one ffmpeg rawvideo reader per clip and file, picking the nearest frame for speed mapping). The renderer composites it with the same compositor class, reads the pixels back and streams them to the encoder over IPC. Audio is rendered separately by `shared/audio.ts` (atempo or asetrate for speed, `volume=eval=frame` expressions that mirror the JS keyframe easing, fades, mono duplicated to stereo the way Chromium plays it).
- **Derived media ("variants").** Reverse (chunked, so memory stays bounded at 4K), stabilise (vidstab two-pass, falling back to deshake) and denoise (afftdn) are ffmpeg jobs that write files. Preview and export both read the same file, so they always match.
- **Colour matrix.** Untagged HD is decoded as BT.709 and untagged SD as BT.601, which is what Chromium does. ffmpeg alone assumes BT.601, which shifted untagged HD colours in export. This was found by the parity test.
- **Encoders.** Hardware encoders are detected by actually test-encoding with each one (VideoToolbox, NVENC, QSV, AMF, MediaFoundation). If a hardware encode fails, the export retries automatically with software x264/x265. HEVC is tagged `hvc1` for Apple players.

Measured parity (e2e/phase2.spec.ts): the same frame from preview and export differs by at most 3/255 per channel. That covers a keyframed scale, a chroma-keyed overlay on a desaturated clip, the middle of a dissolve, and a reversed 2× clip.

Known limits:
- Speed curves play silent (constant speed keeps audio, with or without pitch).
- Denoise is ignored while a clip is reversed.
- Stabilise and reverse can't be combined on one clip.
- Export decode is software ffmpeg.

## Phase 3 (built): captions, voice, cut-outs, templates

- **Captions.**
  - `electron/asr.ts` runs a speech engine as a separate process on a 16 kHz mix of the voice tracks (music tracks are optional).
  - **whisper.cpp** (`whisper-cli --output-json-full`) has tiny, base and small models in 99 languages. The model is downloaded once from the official whisper.cpp repository and checked for the ggml header and expected size.
  - **pocketsphinx** (`pocketsphinx single`, English) is the offline fallback, and ships with its model.
  - `shared/captions.ts` turns word timings into lines: breaks at sentence ends, pauses over 600 ms, 32 characters or 3.5 s. Lines never overlap.
  - Captions live on a text track marked `captions`, with per-word timings, so the "highlight spoken word" style lights the current word in preview and export alike (`LayerDesc.activeWord`).
  - SRT import and export.
- **Text to speech** uses the operating system's own voices: macOS `say`, Windows System.Speech, Linux espeak-ng. Nothing to license. The text is passed through environment variables, never spliced into a script.
- **Background removal.**
  - The MediaPipe selfie segmenter (WebAssembly, Apache-2.0, a 250 KB model bundled in `resources/models`) runs in the renderer.
  - Main streams decoded frames to it and encodes the returned masks into a `matte` variant video.
  - Preview and export both multiply the layer alpha by the matte, so they match. Measured: the same pixel is identical in preview and export.
- **Auto reframe** samples frames, finds the person's centre and writes `x` keyframes on a cover-scaled clip. It reuses the keyframe system, so playback and export need no extra code.
- **Templates.**
  - Four original built-in templates, plus "Save as template".
  - Picture clips become `slot:N` placeholders; stickers, voice-overs and music are copied into the template.
  - A split-screen slot fills its region by computing a cover crop.
- **Extras:** 12 original SVG stickers, GIF export (palette generation, up to 15 fps), audio-only AAC export, and export presets per platform.
- **Security:** production loads from a custom `app://bundle` protocol instead of `file://`. The CSP only adds `'wasm-unsafe-eval'` for WebAssembly, so no general eval is allowed.

Not verified in the build container:
- **The two speech engines were never run.** Compiling third-party code was not permitted there. Their output parsers are tested against recorded output in each engine's documented format, and the end-to-end test drives the full captions flow with a recorded-output engine (`REELWRIGHT_ASR_FIXTURE`).
- **Background removal on real people.** The test footage has no person in it, so only the pipeline and parity are proven.

Packaging must ship `whisper-cli`, `pocketsphinx` and its model in `resources/bin` and `resources/models`. CI should build them per platform.

## Later
- Accounts and payments for a Pro tier: Stripe Checkout plus a license key checked offline.
- Cloud sync.

