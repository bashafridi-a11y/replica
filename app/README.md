# Reelwright (working name)

A desktop video editor.

- **Phase 1:** the core edit loop. Import, a multi-track timeline, text, music, and MP4 export with no watermark.
- **Phase 2:** effects and finishing.
  - keyframes with easing, and in/out/loop animations (including typewriter text)
  - speed: constant, curves, reverse, freeze frame
  - 14 transitions, 14 effects on an effect track, 12 filter looks
  - colour adjustments and .cube LUTs
  - masks, chroma key and 9 blend modes
  - stabilise and noise reduction
  - auto-ducking, beat detection and markers
  - 4K / 60 fps / HEVC export with hardware encoders
  - version history, and a settings screen
The plan is in `../replica/` (`recon.md`, `architecture.md`, `features.csv`).

## Run it

Needs Node 20+ and ffmpeg/ffprobe on your PATH (or set `FFMPEG_PATH` / `FFPROBE_PATH`).

```bash
npm install
npm run build
npm start
```

For development with hot reload of the UI, run `npm run dev`.

## Test

```bash
npm test
```

That runs the timeline logic tests plus real ffmpeg export tests that check the output frame by frame.

```bash
xvfb-run -a npx playwright test
```

That runs the end-to-end tests, which drive the real Electron app (on macOS or Windows, drop `xvfb-run -a`). `phase2.spec.ts` compares preview and export pixel by pixel on the same frames.

## Layout

| path | what |
| --- | --- |
| `shared/types.ts` | project file schema (versioned JSON) |
| `shared/timeline.ts` | every edit as a pure function: place, split, trim, move, ripple, link, snap |
| `shared/layout.ts` | export size and fade gain |
| `shared/anim.ts` | keyframes, easing, speed curves, animations |
| `shared/frame.ts` | `describeFrame()`: what to draw at time t, used by both preview and export |
| `shared/audio.ts` | builds the ffmpeg audio mix (speed, volume keyframes, fades) |
| `shared/looks.ts` | filters, effects, transitions, blend modes, .cube parser |
| `src/lib/gl/` | the WebGL2 compositor and its shaders, the one renderer for preview and export |
| `electron/` | main process: project storage (atomic saves and version history), media jobs (probe, filmstrip, waveform, proxy, reverse/stabilise/denoise), `media://` range server, frame exporter |
| `src/` | React UI: home, editor, preview engine (`lib/engine.ts`), timeline, inspector, export runner |

## Keyboard

Space plays or pauses. S or Ctrl+B splits. Delete removes. Ctrl+Z undoes and Ctrl+Shift+Z redoes. Ctrl+C, X, V and D copy, cut, paste and duplicate. ←/→ steps a frame (add Shift for a second). Home and End jump to the start and end. N toggles snapping. Ctrl +/− zooms the timeline, as does Ctrl+wheel. Ctrl+E opens export. M adds or removes a marker.

## Before selling it

- Bundle a properly licensed ffmpeg per platform. Either an LGPL build with hardware H.264 encoders, or a commercial x264 license. `libx264` is GPL. See `architecture.md`.
- Pick the real name and brand with `/replica-brand`. "Reelwright" is a placeholder.
