# Test plan: Keepframe desktop

Flows are from `recon.md`. Case IDs are `Fxx-H#` for the happy path, `E#` for an edge case and `N#` for a negative case. **Spec** names the automated test in `app/e2e/`; *manual* means it needs a real machine, a person or hardware this build environment doesn't have.

Every end-to-end spec runs the real Electron app. `bughunt.spec.ts` also fails on any renderer console error or uncaught exception, and runs an axe accessibility scan (serious and critical issues) on Home, the New project dialog, Editor, Export, Settings and Templates. Colour contrast is checked separately from the design tokens by `contrast.py`.

| ID | case | spec |
| --- | --- | --- |
| F01-H1 | New 9:16 project → import → add to main → split, delete, undo/redo → trim → export | editor |
| F01-E1 | File names with emoji and accents import, preview and export | bughunt |
| F01-E2 | Very long project name (300+ characters) with emoji | bughunt |
| F01-E3 | Double click on Create makes one project | bughunt (BUG-1) |
| F01-E4 | Keyboard only: focus New project, Enter, Enter | bughunt |
| F01-E5 | Delete media that's on the timeline; undo restores clips and thumbnails | bughunt |
| F01-E6 | Untagged HD vs SD colour handling matches the preview | phase2 |
| F01-N1 | Unsupported file (.txt) and truncated mp4: clear error, nothing added | bughunt |
| F01-N2 | Mixed good and bad files: good ones import, bad ones are reported | bughunt |
| F01-N3 | Source file moved away: shown offline, export blocked | editor |
| F02-H1 | Title from a preset, edit text, drag it on the canvas, undo | editor |
| F02-H2 | Captions generated (recorded engine), styled, edited, split, merged, SRT out and in | phase3 |
| F02-E1 | Empty text, emoji text, 600-character mixed-script text | bughunt |
| F02-E2 | Accents and 7 scripts render with bundled fonts | fixes |
| F02-E3 | Whisper tokens that split a character never show "�" | unit: captions |
| F02-E4 | Split with the playhead at a clip's first frame: a hint, no split | bughunt |
| F03-H1 | Music on an audio track, volume, fades | editor |
| F03-H2 | Ducking under voice, beat detection | phase2, phase2b |
| F03-E1 | Mono sources play at full level in export, as in the preview | unit: anim |
| F04-H1 | Keyframed scale: preview matches export within 3/255 | phase2 |
| F05-H1 | Overlay with green screen, masks, blend | phase2, phase2b |
| F06-H1 | Transitions and effects; preview matches export mid-dissolve | phase2 |
| F07-H1 | Speed 2×, curves, reverse, freeze | phase2, phase2b |
| F08-H1 | Green screen and background removal; preview matches export | phase2, phase3 |
| F09-H1 | Export H.264, HEVC, GIF, audio-only, loudness targets | editor, phase2b, phase3, fixes |
| F09-E1 | Double click on Export starts one export | bughunt (BUG-2) |
| F09-E2 | Cancel an export mid-way: no output file, no part-file left over | bughunt |
| F09-E3 | Empty timeline: Export disabled | bughunt |
| F09-E4 | Encoder stalls; output black, silent, too short or wrong size | unit: verify |
| F09-E5 | 30-minute export stays in A/V sync | long-sync (`LONG=1`) |
| F10-H1 | Close and reopen: everything restored | editor |
| F10-E1 | Close the window right after an edit (before autosave): the edit is kept | bughunt |
| F10-E2 | Reload the window in the editor (crash-recovery path) | bughunt |
| F10-E3 | Package a project and open it as a new one | fixes, unit: pack |
| F10-N1 | Package that tries to write outside its folder is refused | unit: pack |
| F11-H1 | Built-in template with photos; save your own template | phase3 |
| F11-E1 | Split-screen slots cover their region for any aspect ratio | unit: captions/templates |

Not applicable to a local, single-user desktop app: second user's data, expired session, slow network, payments, time zones.

## Manual pass (not possible in the build environment)

- **Speech engines:** real `whisper-cli` and `pocketsphinx` transcribing real speech. Compiling them wasn't permitted here.
- **Hardware encoders:** VideoToolbox, NVENC, QSV, AMF and MF exports, plus the fallback when a GPU driver hangs. No GPU here.
- **Background removal on real people:** cut-out quality on 3–5 real clips (hair, motion, low light).
- **OS integration:** native file dialogs, drag and drop from Finder and Explorer, the macOS menu shortcuts (⌘Z, ⌘C…), `say` and SAPI voices.
- **Displays:** HiDPI and Retina preview sharpness; a 4K timeline on an 8 GB laptop.
- **Screen readers:** a VoiceOver or NVDA pass. axe checks the markup, not the actual experience.
