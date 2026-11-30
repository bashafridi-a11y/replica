# What CapCut users hate, and what Reelwright does about it

Date: 2026-11-30

## How solid this is: read first

- **Verbatim evidence: 2 Reddit quotes** (`reviews.csv`), both with links. Every theme below is **thin** by the skill's own rule: under 3 reviews, one source.
- **Leads: 20 points from an AI-written summary of reviews**, pasted in by the founder. It cites Reddit, YouTube, Trustpilot, the App Store, LoopDesk and Facebook "fb-answers" pages. I could not open any of those sources from the build environment, because its network policy blocks review sites. So the leads are **unverified**: they show where to look, not proof.
- **Not collected:** App Store feed, Hacker News, Trustpilot, G2, Capterra. The skill's target is 100+ reviews from 3+ sources. Collect more before betting the roadmap on any single theme, ideally by running `/replica-entrepreneur` where those sites are reachable.

Leads are cited below as **L#**, which matches the numbering in the pasted summary (1–20).

## 1. What they hate

| # | problem | verbatim evidence | leads | thin? |
| --- | --- | --- | --- | --- |
| 1 | **Exports locked behind surprise paywalls.** An update re-labels assets you already used as Pro, and the export button stops working until you find and remove them. | 1 quote: ["…triggers an intentional export lockout that bricks the render button on an existing project until you manually scrub through your cuts, hunt down, and rip out the asset they..."](https://www.reddit.com/r/CapCut/comments/1wzzs25/capcut_is_scamming_their_customers/) | L7, L14, L15, L4 | thin |
| 2 | **Exports hang or come out black or silent**, especially with hardware encoding on, on 8 GB laptops, or on Snapdragon (ARM) PCs. | none | L6, L16 | unverified |
| 3 | **Long or 4K timelines stutter when scrubbing**, even on capable PCs. | none | L9 | unverified |
| 4 | **Audio drifts out of sync** on long Windows timelines. | none | L18 | unverified |
| 5 | **AI credits run out fast**, with uneven results. | none | L8 | unverified |
| 6 | **Account and subscription problems:** Pro not recognised across devices, hard to cancel. | none | L10 | unverified, and goes to `/replica-launch` |
| 7 | **Captions drop accents and diacritics** in non-English scripts, or freeze while generating. | none | L19 | unverified |

## 2. What is missing (asked for by name)

| # | feature | evidence | Reelwright today |
| --- | --- | --- | --- |
| 1 | **Edit by transcript**: delete words to cut the video (free in CapCut per L12) | L12 | **missing** |
| 2 | **Loudness normalisation** to a platform target in one click | L3 | missing (we have denoise and ducking only) |
| 3 | **Vocal isolation** | L3 | missing; needs a separation model (L) |
| 4 | **Bilingual and translated captions** | L2 | partial: Whisper can transcribe 99 languages, but there's no translated second line |
| 5 | **Moving projects between devices** without paying for cloud storage | L5, L17 | missing |
| 6 | **Log colour and VST audio plugins** (from people comparing with DaVinci Resolve) | L20 | LUTs yes; log and VST no. This is out of our lane. |

## 3. What is unsolved (whole jobs the original ignores)

- **Creators who want to own their exports.** On CapCut, what you can export depends on the current build, your region and the price list (L4, L7, L14, L15, quote 1). Nobody promises "what you made stays exportable".
- **Everyday-laptop editors.** People on 8 GB machines, Windows on ARM and long gameplay recordings are told to "buy a better PC" (L9, L16).
- **People who don't want an account or the cloud.** Free cloud storage was removed (L17), Pro status sync breaks (L10), and AI runs on paid server credits (L8).
- **The second quote cuts the other way:** "free CapCut covers all of that" for UGC creators. The free tier is good enough for many people, so the free experience *is* the competition, not the Pro price.

## 4. Fix plan

Ranked by evidence × how cheap the fix is. The **Today** column is checked against the code as it stands.

| # | fix | size | skill | evidence | Today |
| --- | --- | --- | --- | --- | --- |
| 1 | **Never lock an export.** No Pro-only assets inside the editor; if a paid tier ever exists, anything already placed on a timeline stays exportable forever. Make this a written promise in the product and on the site. | S | `/replica-launch` (promise), `/replica-build` (enforce) | quote 1, L4, L7, L14, L15 | Already true: there is no paywall in the code. The promise just isn't stated anywhere yet. |
| 2 | **Export watchdog.** If the encoder makes no progress for 20 seconds, kill it and retry with software. Then **verify the file** before saying "done": video stream present, correct duration, not all black, audio not silent when the timeline has sound. | S | `/replica-build` | L6, L16 | We fall back to software when a hardware encode *fails*, but not when it *hangs*. We don't check the output file. |
| 3 | **Preview quality setting** (full, half, quarter) and a low-memory mode for long or 4K timelines. | M | `/replica-build` | L9, L16 | Proxies exist; there's no preview-resolution control yet. |
| 4 | **Edit by transcript**: show the caption words as text, and deleting words cuts the matching ranges on the main track (ripple). | M | `/replica-build` | L12 | Captions already store word timings, so most of the hard part exists. |
| 5 | **Loudness normalisation on export** (−14 LUFS for social platforms, −16 for podcasts), using ffmpeg two-pass `loudnorm`. | S | `/replica-build` | L3 | missing |
| 6 | **Package a project** into one file (project plus media) and open it on another computer. No account, no cloud. | S–M | `/replica-build` | L5, L17, L10 | missing |
| 7 | **Captions in every script.** Bundle open-licensed Noto fonts for Arabic, Devanagari, CJK and Cyrillic, and test that accents and diacritics survive the whole path from engine output to export. | S | `/replica-build` + `/replica-test` | L19 | Latin and Cyrillic glyphs are bundled (Inter); other scripts fall back to whatever fonts the system has. |
| 8 | **Windows on ARM build** and an 8 GB RAM test machine in CI. | M | `/replica-deploy` | L16 | not built yet |
| 9 | **Long-timeline sync test:** export 30+ minutes and check that audio and video are still aligned at the end. | S | `/replica-test` | L18 | Export is frame-accurate by design, but there's no long-duration test yet. |

Already done, and worth saying out loud on the site:
- **On-device AI, no credits** (L8). Captions, background removal and voices all run locally.
- **Watermark-free 4K/60 exports** (L4).
- **Proxies for weak machines** (L13).
- **No account** (L10).

Pricing complaints and cancellation pain go to `/replica-launch`.

## Status (2026-11-30)

| # | fix | status |
| --- | --- | --- |
| 1 | Never lock an export | Done. The promise is stated in the export dialog; there was never a paywall in the code. |
| 2 | Export watchdog and output check | Done. Every export in every test suite now goes through the check. |
| 3 | Preview quality | Done: full, half or quarter. A separate low-memory mode wasn't built. |
| 4 | Edit by transcript | Done, plus "select filler words" and "remove pauses". |
| 5 | Loudness normalisation | Done. Social −14 LUFS and podcast −16; the end-to-end test measured within 1.5 LU. |
| 6 | Project packages | Done. A `.reelpack` file is a plain tar, opens on import, and refuses unexpected file names. |
| 7 | Captions in every script | Done. Also fixed a real bug: Whisper tokens that split one character turned accents into "�". |
| 8 | Windows on ARM build | Moved to `/replica-deploy`. |
| 9 | Long-timeline sync test | Passed. A 30-minute export (30 clips, one at 1.5× and one at 0.75×) had all 360 flashes matched to their beeps. Typical offset was 0.1 ms at the start, 25%, 50%, 75% and the end; the worst was 31.9 ms, under one 24 fps frame (41.7 ms). The worst case is expected on the speed-changed clips, where a flash can land between two frames. Run it with `LONG=1` (about 32 minutes here). |

## 5. Positioning

**A. Own your exports (recommended)**
> For creators who've had a finished edit held hostage by a surprise paywall, Reelwright exports everything you make — 4K, no watermark, no account — and never takes it back.
>
> Evidence: paywall/lockout, 1 verbatim quote and 4 leads, from 1 source. Thin, but the leads all point the same way.

**B. Runs on the laptop you already have**
> For editors on everyday laptops whose exports hang or come out black, Reelwright checks every export before it says "done" and works on 8 GB and ARM machines.
>
> Evidence: export reliability, 0 verbatim quotes and 3 leads. Needs fixes 2, 3 and 8 shipped before it can be claimed.

**C. Private by default**
> For creators who don't want their footage in someone else's cloud or their AI on a credit meter, Reelwright does captions, cut-outs and voices on your own computer.
>
> Evidence: credits, cloud and account issues, 0 verbatim quotes and 3 leads. It's true today; the demand evidence is the weakest of the three.

**I recommend A, with C as the supporting line.** A is the only theme backed by a verbatim quote. It's already true in the product, so we can claim it on day one, and it's the hardest for CapCut to copy because their business model depends on the paywall. B becomes claimable after fixes 2, 3 and 8.

Rules for using these:
- Don't use CapCut's name in the product name, ads or store listing.
- Any direct comparison page needs a lawyer's review.
- Don't put reviewers' words on the landing page; they're research, not testimonials.

Next: `/replica-brand`, using angle A.
