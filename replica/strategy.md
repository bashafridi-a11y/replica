# Keepframe: product strategy, checked against what exists

Date: 2026-12-01. This answers the "Principal PM / cross-platform UX" brief, but measured against **Keepframe as built**, not a blank page. Where a recommendation is my judgement rather than evidence, it says so. User evidence comes from `replica/fixes.md` (public reviews, thin but specific) and `replica/feedback.md`.

**The one-line strategy:** *the AI editor that never holds your video hostage.* Everything that can run on your device does, for free, with no credits and no watermark. You pay only for things that genuinely cost us money: cloud generation, sync storage and team features.

---

## 0. Where Keepframe stands against the brief

| Brief pillar / platform item | Keepframe today | Gap |
| --- | --- | --- |
| **1. Rough-cut and transcript editing** | ✅ Edit by transcript; one-click **Auto-edit**: fillers, stutters, retakes (keeps the last take), silences, punch-in zooms. Desktop. | Mobile has none of it. No multi-cam. |
| **2. Social and multi-format** | ✅ Auto reframe (follows one person); ✅ short-form animated captions (Punch, One word, Word box, Neon); ✅ safe-zone overlay for TikTok/Reels/Shorts; ✅ platform export presets | ❌ **Long-to-short highlight extraction** (next on the plan). ❌ Multi-person *active speaker* tracking. ❌ Batch multi-aspect export. |
| **3. Audio polish** | ✅ Denoise, ✅ ducking, ✅ loudness normalisation (−14/−16 LUFS), ✅ offline voice-over | ❌ Studio voice isolation (needs a separation model). ❌ Prompt-generated music/SFX. ❌ Licensed music library. |
| **4. Generative visuals and scenes** | ✅ Background removal; ✅ **Magic eraser** (clean plate, fill, AI inpainting, offline); ✅ face retouch and body shape | ❌ Text/image-to-video B-roll. ❌ Object *swap*. ❌ Brand kit. ❌ Character consistency. ❌ Ageing (approved: photos via cloud). |
| **5. Hybrid control** | ✅ Full timeline, keyframes, speed curves, colour, LUTs, masks, chroma, transitions, effects, templates | ❌ Prompt-to-edit ("make it 45 s, cut the intro"): planned as opt-in cloud AI. ❌ A true beginner mode. |
| **Desktop** (macOS, Windows) | ✅ Signed and notarised Mac builds; Windows unsigned; Linux too | Windows code-signing certificate. |
| **iOS / Android** | ⚠️ Basic editor (import, trim, split, speed, text, export). Native exporters written but **never compiled**. | Everything AI. A real device build. |
| **Cloud sync, proxies, handoff** | ✅ Proxies on desktop; ✅ `.keepframe` package to move a project by file | ❌ Sync, ❌ handoff, ❌ accounts. |

**Verdict:** the desktop editor already covers pillars 1, 2, 3 and 5, and most of 4, *on-device*. That's the moat. The biggest gaps against the brief are **long-to-short**, **mobile AI**, **sync**, and **generative B-roll and music**.

---

## 1. Personas and cross-device workflows

### Short-form creators (TikTok, Reels, Shorts)
- **Job:** post daily; the hook in the first 2 seconds decides everything.
- **Pain:** caption styling takes forever; app buttons cover the text; trending formats change weekly; exports get paywalled after an update (`fixes.md`, quote 1).
- **Must-have AI:** auto-edit talking takes ✅, animated captions ✅, safe zones ✅, beat-synced montage (planned), **hook suggestions** (cloud, planned), trend templates.
- **Cross-device:** *capture and finish on the phone* for most posts; desktop for the weekly "big" video. Mobile must be the full short-form tool, not a viewer.
- **Opinion:** don't chase trend templates as content (they go stale and need staff). Ship **template structure** (cut rhythm, caption style, zoom pattern) that users apply to their own footage.

### Performance and brand marketers
- **Job:** 10–30 variants of one ad: different hooks, ratios and lengths, on brand, measured.
- **Pain:** re-doing the same edit for every ratio; off-brand fonts and colours; legal worry about AI faces and music rights.
- **Must-have:** **brand kit** (fonts, colours, logo, caption style), **variant builder** (swap hook, CTA or music → batch export 9:16/1:1/4:5/16:9), safe zones ✅, licensed music with licence records, background removal ✅ and swap.
- **Cross-device:** desktop only, in practice; phone for approvals. **Opinion:** skip "AI avatars" at launch. They're commodity, expensive, and a trust risk. Win on variants and brand control instead.

### Podcasters and long-form creators
- **Job:** a 1–2 hour multi-cam recording → a clean episode + 5–10 clips a week.
- **Pain:** cloud upload of hours of 4K; transcription credits; slow renders; drift on long timelines (`fixes.md`, L18 — we test 30-minute sync).
- **Must-have:** transcript editing ✅, filler/silence removal ✅, **long-to-short extraction** (next), **multi-cam speaker switching** (new), voice isolation, loudness ✅, batch clip export with captions.
- **Cross-device:** desktop-first, because the files are huge. **Opinion:** this is the persona where on-device wins outright: no uploading 40 GB to anyone. Lead the podcaster pitch with "your recording never leaves your computer".

### Casual users
- **Job:** "make something nice from my holiday" in under a minute.
- **Pain:** timelines are scary; subscriptions for one video; watermarks.
- **Must-have:** **Magic edit** (pick photos/videos → auto montage to music, beat-synced), one-tap fix (lighting, loudness, stabilise ✅), share.
- **Cross-device:** phone only. **Opinion:** casual users are acquisition, not revenue. Make them love the free tier and tell friends.

---

## 2. Adaptive UX across beginners and pros

**Recommendation: one project, two faces, the same file.**

| | **Express** (default on phones; casual users) | **Studio** (default on desktop; pros) |
| --- | --- | --- |
| Entry | "What are you making?" → Reel / Highlight / Talking video / Podcast clip | Media bin + timeline |
| Editing | Cards: *Cut the umms*, *Add captions*, *Fit to 9:16*, *Match to music*, each one tap, previewed, undoable | Full timeline, keyframes, masks, colour, every AI tool as a panel |
| Timeline | Hidden; a simple scene strip | Always visible |
| Escape hatch | "Open in Studio" on any card: the same project, the edit visible on the timeline | "Express" button on top: the same cards applied to the selection |

Rules that make this work. These are design principles, not evidence:
1. **Every AI action is a normal edit:** cuts, keyframes and clips you can see and undo. Keepframe already works this way (auto-edit is one undo step), and it's the core of trust.
2. **Progressive disclosure by task, not by "pro mode" switches:** the AI tab ✅ holds one-click tools, and the inspector holds the dials.
3. **The phone UI is not a shrunken desktop:** centre playhead, bottom sheets, thumb reach (the mobile app already does this).

### Cross-device sync, honestly

The brief wants seamless cloud sync. Keepframe promised *no account, private by default*. Both can hold:
- **Local-first is the source of truth.** Projects live on the device. Today, moving one means a `.keepframe` package file ✅, which works with no account.
- **Optional Keepframe Sync** (paid, sign-in required only for sync): it syncs the **project file and small proxies** (720p) for a phone to edit against, and **full-resolution media only on request**. Export on the device that has the originals; if it doesn't have them, it fetches them first.
- **Handoff:** "Continue on desktop" shows a QR code or notification; desktop opens the same project at the same playhead.
- **Conflict rule:** last-writer-wins per clip, with a visible "edited on iPhone 2 min ago" history entry. Never silently merge.
- **Engineering reality:** sync is a backend product (auth, storage, conflict handling, billing). It's the single biggest build on this list. Don't start it before mobile AI and long-to-short exist.

---

## 3. Frustration audit: why users churn

| Complaint | Evidence | Keepframe's answer | Status |
| --- | --- | --- | --- |
| **Exports locked behind surprise paywalls** (assets re-labelled "Pro" after an update) | 1 verbatim review (`fixes.md`), several leads | No paywall on any export, ever. Anything on a timeline stays exportable. **State it as a written promise.** | ✅ in code; promise not yet on a site |
| **Unpredictable AI credit burn** | leads only (L8) | All on-device AI (captions, auto-edit, eraser, retouch, background removal) is **unlimited and free**. Credits only for cloud generation, shown as a price *before* you press. | ✅ on-device; cloud pricing not built |
| **Exports hang or come out black/silent** | leads (L6, L16) | Export watchdog + output verification ✅. CI tests the finished app on every platform ✅. | ✅ |
| **Slow, stuttery timelines on normal laptops** | leads (L9) | Proxies ✅, preview quality setting ✅ | ✅ |
| **Audio drift on long timelines** | lead (L18) | 30-minute sync test (worst 31.9 ms) ✅ | ✅ |
| **Account and subscription pain** | leads (L10) | No account needed for anything local. Sync is the only thing that needs one. | ✅ |
| **Bloated mobile UIs** | judgement | Express mode; phone-first layout | ⚠️ partial |
| **Uncanny AI visuals** | judgement | Gentle defaults (retouch), "process again" for the AI eraser, no AI avatars at launch, previews before applying | ✅ approach |
| **Slow cloud rendering** | judgement | Render locally; the cloud is never in the export path | ✅ |
| **Captions break in non-Latin scripts** | lead (L19) | Fonts for every script bundled, tested ✅ | ✅ |

---

## 4. Roadmap: MVP vs differentiators vs future bets

### MVP table stakes (needed to launch on any platform)
| Feature | Desktop | Mobile |
| --- | --- | --- |
| Timeline editing, text, music, transitions | ✅ | ⚠️ basic |
| Auto captions + animated styles | ✅ | ❌ **build** (Whisper on device) |
| Filler/silence removal | ✅ | ❌ build |
| 9:16 reframe | ✅ | ❌ build |
| Watermark-free export at any resolution | ✅ | ⚠️ exporters uncompiled |
| Background removal | ✅ | ❌ build |
| Loudness/noise cleanup | ✅ | ❌ build |

**The real MVP blocker is mobile.** The desktop app is already beyond MVP. *Opinion:* launch **desktop first** (it's ready, signed and tested), then mobile with captions + auto-edit + reframe as its v1 AI.

### High-impact differentiators (reasons to switch)
1. **"Your exports are yours" + unlimited on-device AI.** The positioning, already true in code.
2. **Long-to-short for podcasts, done locally.** Next on the build plan.
3. **Auto-edit talking video**, which is built. Lead the marketing with a before/after.
4. **Magic eraser offline** (clean plate + AI), which is built and rare in this price class.
5. **Variant builder for marketers:** hooks × ratios × lengths → batch export. New.
6. **Multi-cam podcast switching** by active speaker (audio level + face). New.
7. **Brand kit**, which also feeds the variant builder. New.

### Phase 2 / future bets
- Opt-in cloud: prompt-to-edit, hook/title/hashtag writing, smarter highlight picking (Claude; transcript only, never video)
- Ageing on photos (cloud image model, consent prompt), already approved
- Voice isolation (on-device separation model)
- Licensed music library + licence check; YouTube upload first, TikTok/Instagram after their app review
- Prompt-generated music/SFX (cloud; check the licences of the generated audio before selling it)
- Text/image-to-video B-roll (cloud, expensive, uncanny risk; last)
- Keepframe Sync + handoff (a backend product: see §2)

**Recommended order** (updated in §6): auto-edit v2 (pause-aware + review) → face-aware captions + custom vocabulary → long-to-short → library search → beat-synced montage → **mobile AI v1** → brand kit + variant builder → cloud AI (opt-in) → music/sharing → Sync.

---

## 5. On-device vs cloud, and how to charge

### Compute split
| Feature | Runs where | Why |
| --- | --- | --- |
| Transcription and captions | **Device** (Whisper; base model ships in the app) ✅ | Free, private, works offline; the core feature must never cost credits |
| Auto-edit (fillers, retakes, silences) | **Device** ✅ | Pure logic on the transcript |
| Background removal, reframe, face/body tracking | **Device** (MediaPipe) ✅ | Real-time capable, small models |
| Magic eraser: clean plate / fill / AI | **Device** ✅ (LaMa, one-time 208 MB download; native runtime) | Slow on long videos but free; set expectations in the UI |
| Noise, loudness, ducking | **Device** ✅ | Classic DSP |
| Voice isolation | **Device** (a separation model, ~tens of MB) | Feasible; quality must be checked |
| Long-to-short scoring | **Device** first (transcript heuristics); **cloud optional** for smarter picks | Free tier gets good-enough clips |
| Prompt-to-edit, hooks, titles, hashtags | **Cloud** (Claude, transcript text only) | Needs a large language model; cheap per request |
| Ageing, object swap, generative B-roll, music generation | **Cloud** GPUs (third-party image/video/audio models) | Too heavy for devices; real cost per use |
| Rendering/export | **Device**, always | Speed, privacy, and no export can be held back by a server |

### Pricing proposal (numbers are placeholders to validate in `/replica-launch`)
| Tier | Price (proposal) | What you get |
| --- | --- | --- |
| **Free** | $0, no account | The whole editor, **all on-device AI unlimited**, any-resolution export, no watermark. Mobile and desktop. |
| **Pro** | ~$8–10/month or ~$70–80/year | Keepframe Sync (projects + proxies), cloud AI (prompt-to-edit, hooks, smart clips) with a monthly allowance, extra caption/template packs |
| **Studio** (marketers, podcasters) | ~$20–25/month per seat | Brand kits, variant builder + batch exports, team sharing, larger cloud allowance, priority support |
| **Cloud packs** | pay-as-you-go | Ageing, generation (B-roll, music): **priced per item and shown before you run it**, never deducted silently |

Rules:
1. **Never charge for export, resolution, watermark removal or anything on-device.** This is the promise; breaking it once undoes the brand.
2. **One account, one subscription across platforms.** Buying on the web unlocks iOS and Android too, and vice versa. Store rules decide where an in-app purchase is *required*; check Apple's and Google's current terms before choosing prices per store (their commission is 15–30%, and the rules on linking to web checkout have been changing).
3. **Cloud allowances in plain units** ("50 smart clips/month"), not abstract credits, with remaining usage always visible.

---

## 6. Second brief: review-backed requirements, checked

The second brief adds requirements it presents as coming from user reviews. **Our own review research (`replica/fixes.md`) didn't surface most of these.** Treat them as plausible, not proven, until a fresh review study (`/replica-entrepreneur`) confirms them. Each one is checked against the code below.

| Requirement | Keepframe today | What's missing | Fix | Runs on | Priority |
| --- | --- | --- | --- | --- | --- |
| **Semantic footage search** ("find where I talk about pricing" across hours of clips) | ❌ (transcript search per project only) | Library-wide transcript index + meaning search | Transcribe every imported clip in the background (Whisper, on device); search words instantly; meaning search with a small on-device text-embedding model | Device | **High:** a podcaster differentiator, cheap once transcripts exist |
| **Smart silence removal that keeps comedic/dramatic pauses** | ⚠️ Auto-edit trims every silence over 0.7 s, so **it can cut a beat after a punchline** | Pause awareness + review | (1) **Pacing presets:** Tight / Natural / Keep beats. (2) Protect pauses after `?`/`!`, before a sentence starting *so/and then/but*, and around laughter. (3) **Review list before applying:** every proposed cut as a row with play/keep, and a "kept on purpose" reason | Device | **Highest:** a flaw in a shipped feature |
| **Laughter/emotion preserved** | ❌ Whisper's `[laughter]`/`(laughs)` tags are **thrown away** by the caption parser | Keep non-speech events | Keep them as timed events (not caption text); never cut inside or right after laughter; offer them as optional captions ("[laughs]") for accessibility | Device | High (with the row above) |
| **Caption accuracy on fast speech, slang, accents** | ✅ Whisper base ships; larger models downloadable. ❌ No custom words | Vocabulary + easy fixing | **Custom vocabulary** (names, slang, brand terms) passed as Whisper's initial prompt; "fix once, fix everywhere" for repeated mis-hearings; a low-confidence word highlight to speed proofreading | Device | High |
| **Captions never cover faces** | ⚠️ Safe zones avoid app buttons; **faces are not checked** | Face-aware placement | Keepframe already tracks faces (retouch). Move each caption line above/below the face box when they'd overlap, and warn in the safe-zone overlay | Device | **High:** cheap, built on existing tracking |
| **One-click AI dubbing/translation with lip-sync** | ❌ (Whisper can transcribe 99 languages; no translation) | Translate → voice → lip-sync | Translated captions first (cheap: a text model). Dubbed voice needs voice synthesis (cloud); **lip-sync needs a video model (cloud, expensive, uncanny risk)**. Require consent for cloning someone's voice | Cloud | Phase 2: captions first, dubbing later |
| **Voice isolation / echo removal that keeps emotion** | ⚠️ Denoise (classic DSP) only | Separation model + gentle control | An on-device speech-separation model with a **Mix slider** (blend some room back), never on by default at 100%; A/B toggle on the clip | Device | Medium–High |
| **Text-based voice regeneration** (fix a misspoken word by typing) | ❌ | Voice cloning | Cloud voice model; **only the user's own voice, with a recorded consent step**; mark regenerated words on the timeline | Cloud | Phase 2 (trust and consent heavy) |
| **Smart music auto-ducking** | ✅ Ducking exists | Speech-aware ducking | Duck from the transcript's speech ranges (already timed), with lead-in/out | Device | Low (mostly done) |
| **Generative B-roll with continuity** (characters, clothes, lighting across shots) | ❌ | Generation + reference control | Cloud only. A "look" reference (character/style images) reused across generations; generations land as normal clips on the timeline | Cloud | Phase 2–3 |
| **Multi-model flexibility in one workspace** | ❌ | Provider choice | Same panel, pick the provider per job, prices shown per job. Don't build until there's a first cloud feature | Cloud | Phase 3 |
| **Background removal / in-scene object erasure** | ✅ Both, on device | Object *swap* | Swap = erase + generate (cloud) | Mixed | Phase 2 |
| **Every AI result editable on a multi-track timeline** | ✅ Auto-edit, captions, eraser, retouch, reframe are all ordinary, undoable edits | — | Keep this as a hard rule for every new AI feature | — | ✅ |
| **Brand kits** | ❌ | Fonts, colours, logos, caption style | Saved kit applied to captions, titles, templates and export end cards | Device | High (marketers) |
| **No dual-credit traps / failed generations** | ✅ No credits exist yet | Policy | **A failed or unusable generation costs nothing:** automatic refund on failure, and a one-tap "this didn't work" refund for the first retry. Price shown before running | — | Launch policy |
| **No aggressive watermarks** | ✅ None, ever | — | Keep the promise public | — | ✅ |
| **Smooth 4K playback** | ✅ Proxies + preview quality setting | Mobile | Same approach on mobile | Device | With mobile |
| **No hogging mobile storage on handoff** | ❌ (no sync yet) | Proxy-first sync | Phones get 720p proxies; originals stay where they were shot or on desktop; export fetches originals only when needed | Cloud (sync) | With Sync |

### The five complaints, and Keepframe's concrete answer

1. **Robotic audio cleanup that kills laughter and emotion:** voice isolation is a **slider, not a switch**, defaulting to about 70%. Laughter and breaths detected by Whisper are protected from gating. Every clip has a one-tap A/B "before/after".
2. **AI cuts that ruin comedic timing:** pacing presets, protected beats (after questions, punchlines, laughter), and a **review list**: every proposed cut is listed with a play button and a keep checkbox before anything changes. One undo still reverts the lot.
3. **Inconsistent generated B-roll:** don't ship generation until it can take reference images. Every generated shot is a normal clip, so it can be replaced, trimmed or graded to match.
4. **AI interfaces that hide the timeline:** a hard rule, already followed. Every AI action produces visible, editable cuts, keyframes and clips. Express mode always has "Open in Studio".
5. **Inaccurate captions and text over faces:** custom vocabulary, low-confidence highlighting, fix-everywhere, and **face-aware caption placement**, using the face tracking that already exists.

### What this changes in the build order

Two cheap fixes jump the queue, because they improve features users will touch first:
1. **Auto-edit v2:** pacing presets, protected pauses and laughter, and a cut review list.
2. **Face-aware caption placement + custom vocabulary.**

Then, as before: long → short clips (now with **library-wide search** right after it), beat-synced montage, mobile AI, brand kit + variants, then opt-in cloud: translation, prompt-to-edit, and later dubbing, voice fixes and B-roll.

## What I'd do next (in this repo)

1. **Long-to-short** (already next): transcript scoring → 9:16 projects with reframe + captions, offline.
2. **Beat-synced montage.** This is also the casual users' "magic edit".
3. **Mobile AI v1:** on-device captions + auto-edit + reframe, plus the first real iOS/Android device build.
4. Then **brand kit + variant builder**, and the opt-in **cloud AI** with clear per-use prices.

Follow-ups the brief offers, and my view:
- **PRD:** worth it once you pick the launch scope (desktop-first vs simultaneous).
- **Wireframes:** most useful for **Express mode** and the mobile AI screens.
- **Model stack:** largely decided and in the code already (Whisper, MediaPipe, LaMa, onnxruntime). The open choices are only the cloud providers for generation.
