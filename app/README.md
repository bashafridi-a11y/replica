# Reelwright (working name)

A desktop video editor. Phase 1 covers the core edit loop: import, then a multi-track timeline, text, music, and export to MP4 with no watermark.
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

That runs the end-to-end test, which drives the real Electron app (on macOS or Windows, drop `xvfb-run -a`).

## Layout

| path | what |
| --- | --- |
| `shared/types.ts` | project file schema (versioned JSON) |
| `shared/timeline.ts` | every edit as a pure function: place, split, trim, move, ripple, link, snap |
| `shared/layout.ts` | geometry shared by preview and export, so they can't disagree |
| `shared/graph.ts` | builds the ffmpeg `filter_complex` export from a project |
| `electron/` | main process: project storage (atomic saves), media jobs (probe, filmstrip, waveform, proxy), `media://` range server, exporter |
| `src/` | React UI: home, editor, preview compositor (`lib/engine.ts`), timeline, inspector, export dialog |

## Keyboard

Space plays or pauses. S or Ctrl+B splits. Delete removes. Ctrl+Z undoes and Ctrl+Shift+Z redoes. Ctrl+C, X, V and D copy, cut, paste and duplicate. ←/→ steps a frame (add Shift for a second). Home and End jump to the start and end. N toggles snapping. Ctrl +/− zooms the timeline, as does Ctrl+wheel. Ctrl+E opens export.

## Before selling it

- Bundle a properly licensed ffmpeg per platform. Either an LGPL build with hardware H.264 encoders, or a commercial x264 license. `libx264` is GPL. See `architecture.md`.
- Pick the real name and brand with `/replica-brand`. "Reelwright" is a placeholder.
