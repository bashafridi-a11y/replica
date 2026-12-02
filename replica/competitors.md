# Keepframe vs CapCut, Premiere Pro and Final Cut Pro: what's missing

Written 2026-12-01 from what each app offered as of mid-2026. These apps update often, so check a row against the
vendor's current release notes before building it. "Pr" is Premiere Pro, "FCP" is Final Cut Pro, "CC" is CapCut.

Each row says how we'd build it:
- **build**: offline, in the app.
- **cloud**: only as the opt-in cloud AI (task #26), never on by default.
- **own**: we make our own open-licensed version. Their catalogues and models are licensed and can't be copied.

## Already at parity, or better (not repeated below)

- **Timeline:** magnetic multi-track timeline, keyframes, speed ramps, transitions, effects, colour basics, LUTs,
  masks, chroma key, blend modes, stabilisation.
- **Captions:** offline auto captions with styles, edit by transcript, filler and pause removal.
- **AI:** auto reframe, background removal, retouch and body shape, magic eraser.
- **Audio and export:** TTS, ducking, beat marks, denoise, loudness normalisation, proxies, 4K/HEVC export.
- **Templates and protection:** templates, stickers, export verification, crash recovery.

## Gaps

### A. Pro editing core (Pr, FCP)
| # | Feature | Has it | Plan |
|---|---|---|---|
| A1 | Several timelines (sequences) per project | Pr, FCP | **done** (new, duplicate, rename, delete; switch as one undo step) |
| A2 | Compound / nested clips | Pr, FCP, CC | **done** (Alt+G; double-click to open; trims, splits, nesting; position, size, turn, fade and volume apply inside) |
| A3 | Trim tools: ripple, roll, slip, slide | Pr, FCP | **done** (tool picker; R roll, Y slip, U slide, A select) |
| A4 | Source viewer with in/out, insert / overwrite / append (three-point editing) | Pr, FCP | **done** (Media tab source viewer; I/O; insert, overwrite, append with each layout's keys) |
| A5 | Markers with names, notes and colours; chapter markers exported to MP4/YouTube | Pr, FCP | **done** (names and colours; chapters in MP4/M4A; YouTube chapter text with its rules) |
| A6 | Scene-change detection (split a long clip at shot changes) | Pr, CC | **done** |
| A7 | Keyboard layouts like Premiere and Final Cut | — | **done** (Keepframe, Premiere Pro style, Final Cut Pro style; shortcut list in Settings) |
| A8 | Bins, keywords, ratings, favourites, smart collections, search media by what's said | Pr, FCP | **done** (bins, keywords, 1–5 stars, filters; search by name, keyword and offline speech index, opening the moment in the source viewer). Saved smart collections still to build |
| A9 | Auditions (alternative takes in one slot) | FCP | build |
| A10 | Multicam: sync angles by audio, switch angles live | Pr, FCP | **done** (line up by sound; keys 1–9 cut to an angle at the playhead; sound from any angle). Angle grid viewer still to build |
| A11 | Sync separate audio to video by waveform | Pr, FCP | build |
| A12 | Adjustment layers (full) | Pr, CC | build (partial today) |
| A13 | Picture-in-picture and split-screen presets | CC | build |
| A14 | Audio roles / lanes (dialogue, music, effects) with stem export | FCP, Pr | build |

### B. Colour (Pr Lumetri, FCP colour tools)
| # | Feature | Has it | Plan |
|---|---|---|---|
| B1 | Curves (RGB, hue vs sat/hue/luma) | Pr, FCP | **done** for master and RGB curves; hue curves still to build |
| B2 | Colour wheels (shadows, mids, highlights) | Pr, FCP | **done** |
| B3 | Qualifiers: change only one colour or one area (HSL key) | Pr, FCP | build |
| B4 | Scopes: waveform, vectorscope, histogram, RGB parade | Pr, FCP | **done** |
| B5 | Auto colour / auto balance | Pr, FCP, CC | **done** (levels and white balance from the frame) |
| B6 | Match colour between two shots | Pr | **done** (pick a reference clip; the result is editable curves) |
| B7 | HDR and log footage (camera log to Rec.709, HDR export) | Pr, FCP | **done** for input: HDR (PQ/HLG) recognised and tone-mapped; S-Log3, V-Log, LogC3, Apple Log per clip. HDR export still to build |

### C. Audio
| # | Feature | Has it | Plan |
|---|---|---|---|
| C1 | Record a voice-over in the app | Pr, FCP, CC | **done** (mic picker, level meter, count-in) |
| C2 | Voice isolation / enhance speech (stronger than denoise) | Pr, FCP, CC | build (offline model) |
| C3 | Audio mixer with per-track volume, pan and meters | Pr, FCP | build |
| C4 | Audio effects: EQ, compressor, limiter, reverb, de-esser | Pr, FCP | build |
| C5 | Voice changer effects | CC | build |
| C6 | Retime music to a set length (remix) | Pr | build |
| C7 | Music and sound effects library | CC, Pr (Adobe Stock) | own (task #27) |

### D. Graphics and text
| # | Feature | Has it | Plan |
|---|---|---|---|
| D1 | Shapes and vector graphics on the timeline | Pr, CC | build |
| D2 | Motion title templates with editable fields (MOGRT-style) | Pr, FCP | build (extend our templates) |
| D3 | 3D titles | FCP | build, later |
| D4 | Caption formats: VTT, SCC, burnt-in or as a selectable track in the MP4 | Pr, FCP | build (SRT exists) |
| D5 | Translate captions | Pr, CC | **done**: into English with Whisper; into 11 languages with Opus-MT (offline, downloaded per language; checked with the real models in CI; no usable Japanese model yet); from any language via English |
| D6 | Teleprompter | CC | build |

### E. AI
| # | Feature | Has it | Plan |
|---|---|---|---|
| E1 | Long video → short clips | CC | **done** (AI tab, batch with other tasks) |
| E2 | Auto montage to the music's beat | CC | **done** (AI tab: tempo and beat grid, pace, length, beat bump) |
| E3 | Object and face tracking: pin text, stickers or blur to a moving thing | Pr, FCP, CC | **done** for objects: box it on the preview, then blur/pixelate it or pin a clip (editable keyframes). Tracks forward from the playhead; automatic face finding still to build |
| E4 | Object mask: isolate any object over time | Pr, FCP | build (person-only today) |
| E5 | Smooth slow motion (optical flow frame interpolation) | Pr, FCP, CC | **done** (motion-interpolated copy, 4x frames) |
| E6 | Video and image upscaling | CC | build (offline model) |
| E7 | Age older/younger (photos) | CC | cloud (task #28) |
| E8 | Generative extend (AI adds frames to a clip) | Pr | cloud, later |
| E9 | AI video generation, AI avatars, AI voices | CC | cloud, later; may be skipped |
| E10 | Edit by typed instruction | — | cloud (task #26) |

### F. Output and workflow
| # | Feature | Has it | Plan |
|---|---|---|---|
| F1 | Export queue: several exports and formats in one go | Pr (Media Encoder), FCP (Compressor) | build |
| F2 | ProRes and DNxHR export | Pr, FCP | **done** (ProRes LT/422/HQ, DNxHR LB/SQ/HQ in .mov) |
| F3 | Interchange: FCPXML, Premiere XML, EDL, OpenTimelineIO | Pr, FCP | build |
| F4 | Screen recorder | CC | build |
| F5 | Post to TikTok, YouTube and Instagram after a copyright check | CC | **share helper done**: checks the export against each platform's limits, prepares title, caption, hashtags and YouTube chapters, opens the upload page. Direct posting (YouTube API first) still to build; needs your Google developer app |
| F6 | Cloud sync of projects across devices | CC | cloud, opt-in |
| F7 | Review and approval links, team projects | Pr (Frame.io), FCP | cloud, later |
| F8 | Interface in other languages | Pr, FCP, CC | **done**: 10 languages + English, right-to-left for Arabic and Urdu |
| F9 | 360° / VR and spatial (Vision Pro) video | Pr, FCP | build, later |
| F10 | Phone and tablet apps | Pr, FCP (iPad), CC | finish `mobile/` |

## Build order

The cheapest high-demand items come first; each batch ships with tests.

1. **Short-form AI:** E1 long → shorts, E2 beat montage.
2. **Pro editing core:** A1, A2, A3, A4, A5, A6, A7.
3. **Colour and audio:** B1, B2, B4, B5, C1, C2, C3, C4.
4. **Tracking and motion:** E3 tracking, E5 smooth slow motion, A12 adjustment layers, A13 PiP presets, D1 shapes.
5. **Pipeline:** F1 export queue, F2 ProRes/DNxHR, F3 interchange, D4 caption formats.
6. **Organising and multicam:** A8, A9, A10, A11, A14.
7. **The rest offline:** B3, B6, B7, C5, C6, D2, D3, D5, D6, E4, E6, F4, F8, F9.
8. **Online and cloud (opt-in):** #26 typed instructions, E7, #27 library, sharing and copyright, F6, F7, E8, E9.
9. **Mobile:** F10.
