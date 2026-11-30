# Brand: Keepframe

Positioning (from `fixes.md`, angle A):

> For creators who've had a finished edit held hostage by a surprise paywall, Keepframe exports everything you make — 4K, no watermark, no account — and never takes it back.

## Name

**Keepframe**: you keep every frame you make. It says the promise without naming anyone else, it's spellable after hearing it once, and it has no awkward meaning that we know of.

### How we got there

The founder picked **Reely** first. The checks below turned up two problems, so the founder chose Keepframe instead.

Candidates considered (2026-11-30): Reely, Keepframe, Ownframe, Clipkeep, Splicebox, Cutlass, Framehold, Holdframe, Keepcut, Ownreel, Cutkeep, Frameyard, Trimhouse, Clipwell, Splicewise, Takehome, Fullframe, Freereel, Finalcut-style names (rejected: too close to an existing editor), and Reel-anything (rejected: too close to Instagram Reels).

| name | what the checks found | verdict |
| --- | --- | --- |
| Reely | A Mac app named [Reely](https://peerlist.io/eigeorguy/project/reely--app-launch-videos-for-developers) makes launch videos and renders locally, which is the same category. A US mark, [REELLY](https://trademarks.justia.com/owners/reelly-llc-3548265) (Reelly, LLC, serial 87428349), covers mobile app software for uploading and posting. It sounds identical. It's also close to "Reels". | rejected: conflict |
| **Keepframe** | Web search for "Keepframe" app or software found no product with that name. Nearby but different names: Keepsake Frames (photo printing), KeeperTake (a frame-picker app), Frames (film photography notes). | **chosen**, still needs the checks below |
| Ownframe | No results in web search. | fallback |
| Clipkeep | [ClipKeep](https://apps.apple.com/us/app/id6471901130) is an existing iOS video app. | rejected |
| Splicebox | Too close to [Splice](https://apps.apple.com/app/id409838725), an existing video editor. | rejected |

### Screening checks for Keepframe

These are screening checks, not legal clearance. A trademark lawyer should do a proper search before you spend money on the name.

| check | where | status |
| --- | --- | --- |
| web, "name + category" | web search | **run 2026-11-30**: no product named Keepframe found |
| App Store and Play | exact-name search | **to run** (the store sites weren't reachable from the build environment) |
| US trademark | tmsearch.uspto.gov, classes 9 and 42 | **to run** (blocked from the build environment) |
| EU trademark | TMview / euipo.europa.eu eSearch | **to run** (blocked) |
| Canada | ised-isde.canada.ca | **to run** |
| global | WIPO Global Brand Database | **to run** (blocked) |
| domain | keepframe.com / .app / getkeepframe.com via whois or a registrar | **to run** (RDAP was blocked) |
| handles | X, Instagram, TikTok, GitHub `@keepframe` | **to run** |

## Palette

The primary hue is violet, which is a different family from the original's black, white and teal. Values are in `app/src/styles/tokens.css` and mirrored in `replica/design/tokens.json`.

| role | value |
| --- | --- |
| accent | `#6d4cff` (was `#7c5cff`: white text on it only reached 4.3:1) |
| accent hover | `#7d5fff` |
| brand gradient (icon) | `#6d4cff` → `#e24bb0` |
| background / surfaces | `#0e0f12` / `#16181d` / `#1d2026` |
| text / muted / faint | `#e8eaf0` / `#9aa0ad` / `#868c99` (faint was `#6b7180`, which failed AA) |
| danger / warning / success | `#ff5a5f` / `#ffb547` / `#3ccf91` |

`contrast.py replica/design/tokens.json`: 14 pairs, **0 failing AA**.

`brand.json` lists no colours for the sweep. I don't have a verified list of the original's exact brand colour values, so I didn't guess one.

## Logo

A first-draft mark is in `app/resources/brand/mark.svg`, rendered to `icon-16…1024.png` and `icon-ios-1024.png` by `app/scripts/render-icons.mjs`.

**Brief** for a designer, if you want it refined:
- **Idea:** viewfinder corners holding a play frame, meaning "the frame you keep".
- **Mark type:** a symbol plus the wordmark "Keepframe" (Inter ExtraBold, tight tracking).
- **Sizes:** must read at 16 px (the corners merge into a frame) and as a 1024 px app icon.
- **Deliverables:**
  - SVG master
  - 1024×1024 iOS icon with no transparency (done: `icon-ios-1024.png`)
  - favicon set (done)
  - 1200×630 social image (to do in `/replica-launch`)
  - Android adaptive icon foreground and background layers (for the mobile app)
- **Must not resemble the original's mark:** no black-and-white scissor or "cut" shapes, no shared colour pair, no letterform trick on C. The draft uses brackets plus a play triangle on violet, so there's no shared shape or colour.

## Voice

Three words:
- **Plain**, not bland: short words, say what happens.
- **Warm**, not cute: talk like a helpful friend, never baby-talk.
- **Sure**, not pushy: state the promise, never upsell.

| do | don't |
| --- | --- |
| "Saved. It's yours." | "Congratulations!! 🎉 Your masterpiece is ready!" |
| "Can't find 1 file. Use Relink…" | "Error 404: media asset missing" |
| "Every export is yours." | "Unlock premium exports today!" |
| "Put the playhead over a clip, then split" | "Invalid split position" |
| "Nothing here yet." | "You have 0 projects." |

### Strings rewritten in the app

| where | before | after |
| --- | --- | --- |
| home, create card | "Start a new video" | "Make something new" |
| home, create card subline | "Free exports, no watermark" | "Every export is yours. No watermark, no account." |
| home, empty state | "No projects yet. Create one to start editing." | "Nothing here yet. Your first video starts with “New project”." |
| timeline, empty state | "Drag media here to start" | "Drop a clip here to begin" |
| media panel | "or drop videos, photos and audio here" | "or drop videos, photos and sound here" |
| missing media | "N media file(s) are missing. Relink them from the Media panel." | "Can't find N files. Use Relink in the Media panel to point to them." |
| export done | "Export complete" | "Saved. It's yours." |
| split with no clip | "Move the playhead over a clip to split it" | "Put the playhead over a clip, then split" |
| export dialog | n/a | "Everything on your timeline exports, free, forever. Every file is checked before it's saved." |
| window, title, package type | Reelwright, `.reelpack` | Keepframe, `.keepframe` |

## Sweep

`python3 sweep.py . --config replica/brand.json` → **clean**. Nothing of the original's name or domains, nor of the old placeholder names, anywhere outside `replica/`.

Next: `/replica-launch` (landing page, pricing, store listing).
