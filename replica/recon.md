# Recon map: CapCut (desktop, Windows/macOS)

Scope: full desktop editor, phased. Phase 1 is the core edit loop: import, then a multi-track timeline, text, audio and export. Phase 2 adds effects, keyframes, masks, chroma key and speed curves. Phase 3 adds AI tools (auto captions, background removal, TTS) and templates.
For: a product to sell, a general creator video editor positioned as a CapCut alternative.
Date: 2026-11-30

Clean-room note: this map describes what the app does and how users move through it, using public help pages, store listings and general knowledge of the product. No CapCut code, binaries, private APIs, assets, effect presets, fonts, music or stickers are used or copied. The clone gets its own name and brand (see `/replica-brand`).

## Sources

| # | source | URL | notes |
| --- | --- | --- | --- |
| 1 | help center: keyframes on PC | https://www.capcut.com/help/keyframes-in-capcut-pc | Keyframe button only appears with a clip selected; lives in the Transform/Video/Adjust panels |
| 2 | resource: keyframes on PC | https://www.capcut.com/resource/how-to-add-keyframes-in-capcut | Keyframe workflow, Export → resolution/format |
| 3 | pricing page | https://capcut.com/pricing | Free / Standard / Pro tiers, 7-day Pro trial |
| 4 | help: monthly and yearly plans | https://www.capcut.com/help/monthly-and-yearly-plans | What Pro unlocks: premium text templates, effects, filters, cloud storage |
| 5 | help: pricing change | https://www.capcut.com/help/pricing-change | March 2026 restructure; Standard capped at 1080p export |
| 6 | Standard vs Pro comparison | https://capcut.com/resource/capcut-standard-vs-pro | Feature gating by tier |
| 7 | third-party pricing guide | https://www.eesel.ai/en/blog/capcut-pricing | ~$19.99/mo Pro, AI credits; secondhand, verify |
| 8 | Microsoft Store listing | https://apps.microsoft.com/detail/xp9kn75rrb9nhs | Pitch, screenshots, 4K 60fps export, smart HDR |
| 9 | help: UI changes after update | https://www.capcut.com/help/capcut-ui-update-changes | Panels get reorganised between versions |
| 10 | help: update on PC | https://www.capcut.com/help/update-capcut-pc-for-latest-version | Update button in the top-right corner |
| 11 | Seedance 2.5 on CapCut PC | https://www.capcut.com/resource/seedance-2-5-is-now-on-capcut-pc | AI video generation is now in the desktop app |
| 12 | Neowin changelog (4.6.x) | https://www.neowin.net/software/capcut-4601754/ | Camera tracking, custom area tracking |
| 13 | 2026 update roundup (third-party) | https://pixflow.net/blog/capcut-2026-update/ | UI reorganisation, 2K/4K export rules, credits; unverified |
| 14 | the user's own account | — | Not used yet. If you run CapCut yourself, capture S01–S14 states into `replica/screens/`. Check CapCut's terms before using your account to build a competitor. |

Gaps: there is no official public desktop changelog and no public API, so the data model below is inferred from the UI and from project behaviour. Confidence is marked on each entity.

## Core loop

Drop clips onto a timeline, cut them into a short video with text, music and transitions, and export an MP4 sized for TikTok, Reels or YouTube, fast and free of watermarks.

## Screens

| ID | screen | route / how to reach | purpose | key components | states seen |
| --- | --- | --- | --- | --- | --- |
| S01 | Home / project gallery | app launch | Create project, open recent ones, see drafts | sidebar nav, "Create project" CTA, project grid with thumbnails + duration + modified date, search, sort | empty (first run), filled, loading thumbnails, missing-media badge |
| S02 | New project / aspect picker | S01 → Create; also editor ratio menu | Pick the canvas size (16:9, 9:16, 1:1, 4:5, 21:9, custom) | ratio chips, resolution/fps defaults | default |
| S03 | Editor: media panel | default left panel in editor | Import local files, browse imported media | Import button + drag-drop zone, media grid (video/photo/audio), filter tabs, thumbnail hover-scrub | empty, importing (progress), filled, unsupported file error, offline media |
| S04 | Editor: library panels (Audio / Text / Stickers / Effects / Transitions / Filters) | top tab bar of the left panel | Drag assets onto the timeline | category tabs, asset grid with preview on hover, favourites, download-on-demand spinner, Pro badge | loading, filled, downloading, locked (Pro) |
| S05 | Editor: preview player | centre of the editor | Play back the composition, manipulate on-canvas | canvas with safe-area, bounding box with transform handles, play/pause, timecode, zoom-to-fit, fullscreen, ratio menu | playing, paused, rendering-preview, proxy |
| S06 | Editor: properties inspector | right panel, contextual on selection | Edit the selected clip: Video (transform, blend, mask, chroma, stabilise), Audio (volume, fade, denoise), Speed (normal/curve), Animation (in/out/combo), Adjust (colour) | tabbed sections, sliders with numeric input, keyframe diamond per property, reset buttons | nothing selected (project settings), video clip, text, audio, multi-select, locked |
| S07 | Editor: timeline | bottom of the editor | Arrange, trim, split and layer | toolbar (select/split/delete/undo/redo/freeze/reverse/mirror/rotate/crop), main track + overlay tracks + audio tracks + text tracks, playhead, ruler, zoom slider, snapping toggle, linkage toggle, track lock/mute/hide, waveform, keyframe markers | empty ("drag media here"), filled, dragging, trimming, selected, ripple, overflow |
| S08 | Text editor | S04 Text → add, then S06 | Style the text | text input, font picker, size, colour, stroke, shadow, background, alignment, spacing, presets, animation tab | default, editing on canvas |
| S09 | Captions panel | S04 → Captions / "Auto captions" | Generate captions from speech, then edit the lines | language picker, generate button, caption list (editable rows with times), style presets, bulk style | idle, transcribing (progress), done, no speech found, credit-limited |
| S10 | Speed curve editor | S06 → Speed → Curve | Ramp the speed with a bezier | preset curves, curve canvas with draggable points, duration readout | default, custom |
| S11 | Mask / chroma / remove background | S06 → Video → Mask / Remove BG | Isolate the subject | mask shapes (line, mirror, circle, rect, heart, star), feather/invert, colour picker for chroma, intensity/shadow, auto-BG toggle | off, processing, applied |
| S12 | Export dialog | top-right Export button | Render to file | name, location, resolution (480p–4K), bitrate, codec (H.264/HEVC), format (MP4/MOV), fps, audio-only/GIF option, size estimate, Pro-feature warning | idle, exporting (progress % + cancel), done (open folder / share), error, paywall ("remove Pro features or subscribe") |
| S13 | Settings / preferences | gear icon or menu | Configure the app | draft location, cache size + clear, proxy toggle, hardware acceleration, default fps, language, shortcuts | default |
| S14 | Account / subscription | avatar menu | Sign in, see the plan, cloud space | sign-in (Google/TikTok/email), plan card, upgrade CTA, cloud storage meter | signed out, free, Pro |
| S15 | Keyboard shortcuts sheet | menu → Shortcuts | Reference for keyboard shortcuts | shortcut list grouped by area, preset switch (CapCut / Premiere / Final Cut-style) | default |
| S16 | Templates browser | S01 sidebar → Templates | Pick a template and swap media in | grid of template videos, use-template → slot replacer | browsing, slot fill, processing |

## Flows

```
F01 Make a short vertical video from clips (core loop)
    S01 -> S02 (9:16) -> S03 import -> drag to S07 -> split/trim in S07 -> S12 export
    happy path clicks: ~9 (create, ratio, import, select files, drag, split x2, delete, export, confirm)
    edge: variable-frame-rate phone footage, 4K HEVC that stutters (needs proxies), file moved after import, mixed aspect clips (fit/fill), clip longer than track

F02 Add a title and captions
    S07 select -> S04 Text -> drag to S07 text track -> S08 style -> S09 auto captions -> edit lines
    happy path clicks: ~7
    edge: no speech, multiple speakers, non-Latin script fonts, caption overlap with a text title, editing a word re-times the line

F03 Add music and duck it under voice
    S04 Audio or S03 import mp3 -> drag to audio track -> S06 Audio: volume, fade in/out, beat marks
    happy path clicks: ~5
    edge: music longer than video (auto trim at end), sample-rate mismatch, extracting audio from a video clip

F04 Animate with keyframes
    S07 select clip -> move playhead -> S06 diamond on Position/Scale -> move playhead -> change value -> preview S05
    happy path clicks: ~6
    edge: keyframe button not visible (nothing selected, panel collapsed), easing between keyframes, keyframes after a split/trim, deleting a keyframe

F05 Picture-in-picture / overlay
    drag clip onto overlay track in S07 -> S05 resize via handles -> S06 blend mode / mask (S11)
    happy path clicks: ~4
    edge: overlay longer than main track, z-order across many tracks

F06 Transitions and effects
    S04 Transitions -> drop between two main-track clips -> set duration; S04 Effects -> drop on track above clip -> trim effect span
    happy path clicks: ~4
    edge: transition longer than the shorter clip, effect on a gap

F07 Speed ramp
    S07 select -> S06 Speed -> S10 curve preset -> adjust points
    happy path clicks: ~4
    edge: audio pitch with speed changes, reverse + ramp, freeze frame

F08 Green screen / remove background
    overlay clip -> S11 chroma key pick colour -> intensity -> or auto remove BG
    happy path clicks: ~4
    edge: spill, uneven lighting, long processing on 4K

F09 Export and hit the paywall
    S12 -> if Pro features used: warning lists them -> remove or subscribe (S14)
    edge: disk full, export cancelled, GPU encoder unavailable -> software fallback

F10 Reopen a draft later
    S01 project card -> editor restores every track, selection, zoom
    edge: media offline -> relink dialog; crash recovery from autosave

F11 Use a template
    S16 pick -> replace slot media -> tweak text -> S12 export
    edge: user clip shorter than slot, slot count mismatch
```

Number to beat: F01 in 9 clicks and under a minute from launch to export start, for a 30-second, 3-clip vertical video.

## Components

| component | variants | states | used on |
| --- | --- | --- | --- |
| Button | primary (Export), secondary, ghost/icon, danger | default, hover, focus, disabled, loading | all |
| Icon toolbar button | with tooltip + shortcut hint | default, hover, active/toggled, disabled | S05, S07 |
| Tab bar | top (library categories), section (inspector) | default, active, with badge | S04, S06 |
| Asset tile | media, audio row, text preset, sticker, effect, transition | default, hover-preview, downloading, added (✓), locked (Pro crown), favourite | S03, S04, S16 |
| Slider + number field | with unit (%, px, dB, °, x) | default, dragging, keyed, reset | S06, S08, S11 |
| Keyframe diamond | per property | none, on (filled), between keys (half), disabled | S06, S07 |
| Colour picker | swatches, HSV, eyedropper | default, picking | S08, S11 |
| Font picker | list with live preview | loading font, selected | S08 |
| Dropdown/select | small, inline | default, open, disabled | S06, S12, S13 |
| Toggle switch | — | on, off, disabled | S06, S13 |
| Timeline track | main, overlay (video), audio, text, effect, filter, adjustment | default, locked, muted, hidden, drop-target | S07 |
| Timeline clip | video (filmstrip), image, audio (waveform), text, effect, transition chip | default, selected, multi-selected, trimming, dragging, disabled, offline (red) | S07 |
| Playhead + ruler | — | scrubbing, playing | S07 |
| Canvas transform box | — | idle, hover, dragging, rotating, snapping guides | S05 |
| Modal dialog | confirm, export, relink, paywall | open, closing | S12, S14, F10 |
| Progress bar / ring | determinate, indeterminate | running, done, error | S03, S09, S12 |
| Toast | info, success, error | visible, dismiss | all |
| Context menu | clip, track, media item | open | S03, S07 |
| Empty state | media, timeline, projects | — | S01, S03, S07 |
| Curve editor | — | default, dragging point | S10 |
| Project card | — | default, hover (menu), renaming | S01 |

## Inferred data model

```
Project   id, name, created_at, updated_at, canvas {width, height, fps, background},
          duration_ms (derived), cover_frame_ms, draft_path, version
          evidence: S01 cards (name, duration, date), S02 ratio, F10 reopen
          confidence: high

MediaAsset  id, project_id, kind (video|image|audio), source_path, hash,
          duration_ms, width, height, fps, codec, has_audio, proxy_path,
          thumb_strip_path, waveform_path, status (ok|offline|importing)
          evidence: S03 grid, offline badge, proxy setting in S13, F10 relink
          confidence: high

Track     id, project_id, kind (main|video|audio|text|effect|filter|adjustment),
          index (z-order), locked, muted, hidden
          evidence: S07 track headers and toggles
          confidence: high

Clip      id, track_id, kind (media|text|sticker|effect|filter|transition|adjustment),
          asset_id (nullable), timeline_start_ms, duration_ms, source_in_ms,
          speed {mode: normal|curve, rate, curve_points[]}, reversed, freeze,
          volume, fade_in_ms, fade_out_ms,
          transform {x, y, scale, rotation, flip_h, flip_v, crop},
          opacity, blend_mode, mask {shape, x, y, w, h, rotation, feather, invert},
          chroma {color, intensity, shadow}, remove_bg, stabilize,
          color_adjust {exposure, contrast, saturation, temperature, ...},
          animation {in, out, combo, durations}, linked_group_id
          evidence: S06 every tab, S10, S11, F04–F08
          confidence: high (fields), medium (exact grouping)

TextProps  clip_id, content, font_id, size, color, stroke, shadow, background,
          align, letter_spacing, line_height, style_preset_id, is_caption
          evidence: S08, S09
          confidence: high

Keyframe  id, clip_id, property (path, e.g. transform.x), time_ms (clip-relative),
          value, easing
          evidence: S06 diamonds, help article on keyframes (source 1)
          confidence: high

Transition  clip_id of the left clip, preset_id, duration_ms, overlap mode
          evidence: S04 transitions, F06
          confidence: medium (could be its own entity between two clips)

Caption   id, project_id, track_id, start_ms, end_ms, text, words[] {t, text}, language
          evidence: S09 editable rows with times
          confidence: medium (words[] is a guess)

Preset    id, kind (effect|filter|transition|text_style|animation|sticker|font),
          name, params (json), is_pro, downloaded
          evidence: S04 tiles with Pro badges and download spinners
          confidence: medium

Template  id, name, duration, slots[] {start, duration, kind}, base_project
          evidence: S16
          confidence: guess

User / Subscription  id, auth_provider, plan (free|standard|pro), renews_at,
          ai_credits, cloud_bytes_used
          evidence: S14, pricing (sources 3–7)
          confidence: medium

ExportJob  id, project_id, settings {resolution, fps, bitrate, codec, format},
          status, progress, output_path, error
          evidence: S12
          confidence: high
```

Relationships: Project 1-n MediaAsset, Project 1-n Track, Track 1-n Clip, Clip 0-1 MediaAsset, Clip 1-n Keyframe, Clip 0-1 TextProps, Clip n-1 Preset, Project 1-n ExportJob, User 1-n Project.

Desktop note: projects are local-first. Everything except User/Subscription is a JSON project file on disk plus a media cache, not a server database. Cloud sync is a phase-3 "should".

## Feature matrix

See `features.csv`. Must: 30, should: 26, could: 15, skip: 6.

## Out of scope (cannot or should not be cloned)

- **CapCut's music library and sound effects.** Licensed catalogue. Use royalty-free sources you license yourself (e.g. Pixabay/FMA-licensed packs), or let users import their own.
- **Its stickers, effects, filters, transitions, text templates and fonts as designed.** Those are CapCut's assets. Build your own presets; ship open-licensed fonts (Google Fonts/OFL).
- **The templates marketplace and its creators.** That's a network. You can build a template system, but not their catalogue.
- **TikTok integration (one-click post, TikTok login, commercial music clearance).** That's a partner deal. Posting through the official TikTok/YouTube APIs is possible later.
- **ByteDance's AI models (Seedance video generation, their TTS voices).** Use your own or licensed models (Whisper for captions, an open segmentation model for background removal, a licensed TTS API).
- **The CapCut name, logo, UI art and copy.** Rebrand in `/replica-brand`.

## Size

Screens 16, flows 11, entities 12.

Hard parts:
1. **A real-time preview engine.** Decoding several HEVC/4K streams, compositing tracks with transforms, masks, blend modes, chroma and keyframes at 30–60 fps. This needs a GPU compositor (WebGL/WebGPU or native) and hardware decode, plus proxy generation for heavy footage.
2. **The timeline interaction model.** Ripple/magnetic main track, snapping, linked audio, multi-select drag, trim handles, undo/redo over a deep state tree. It must feel instant with 100+ clips.
3. **Frame-accurate export.** Render every effect identically to the preview through ffmpeg/hardware encoders (H.264/HEVC, up to 4K60). Speed curves and reverse need careful timestamp handling.
4. Also hard: AI auto-captions (on-device Whisper), background removal (per-frame segmentation), crash-safe autosave, and cross-platform packaging and codecs (Windows/macOS).

Size: **XL as "full editor", so rescope.** Phase 1, the core loop (F01–F03, F09, F10 with transform, text and basic audio), is **L** (about a quarter for a strong solo dev). Phases 2 (keyframes, masks, chroma, speed curves, transitions/effects) and 3 (AI captions, BG removal, templates, cloud) are each another **L**.

Suggested stack direction for `/replica-architect` to confirm: Electron or Tauri shell. A native helper for decode, encode and compositing (ffmpeg + a GPU compositor), or WebCodecs + WebGPU in the renderer. A JSON project format. A Rust/TS core for the timeline model and undo stack.
