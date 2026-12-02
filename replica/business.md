# Keepframe: business strategy

Date: 2026-12-02. Builds on `strategy.md` (product), `fixes.md` (user complaints), `competitors.md` (feature gaps). Numbers marked **(assumption)** are placeholders to test, not research. The review evidence behind the positioning is thin (see `fixes.md`), so the first 90 days are designed to test it cheaply before spending on growth.

## 1. The bet in one paragraph

Video editing is split between **free, cloud-and-credit apps** (CapCut, Clipchamp) that lock exports and AI behind paywalls, and **pro tools** (Premiere, Final Cut, DaVinci Resolve) that are powerful but slow to learn and have little creator-style AI. Keepframe sits between them: **CapCut-style speed and AI, pro-tool depth, and everything running on your own computer**. No credits, no watermark, no account, no upload. Because the AI runs on the user's device, each extra user costs Keepframe almost nothing. That lets it give away what others charge for, and charge only for things with real value or real cost.

**Positioning line:** *The video editor that never holds your video hostage.*

## 2. Who pays, and why (in order of priority)

| Segment | Why they switch | What they'll pay for | Size of prize |
| --- | --- | --- | --- |
| **1. Podcasters and long-form YouTubers** | Hours of 4K they don't want to upload; transcript editing, auto-edit, multicam, long-to-short, all local | Pro tools (multicam, ProRes, batch clips), natural voices, sync | **Best first wedge:** a clear pain, high willingness to pay, reachable communities |
| **2. CapCut refugees** (creators hit by paywalled exports, credit burn, account issues, or worried about who owns the app) | "Your exports are yours", the same workflow, no lock-in | Mostly free users; some upgrade for pro tools | Huge but price-sensitive: **acquisition engine**, not the revenue engine |
| **3. Freelance editors and small agencies** | Premiere-style keys, XML/EDL, ProRes, colour, multicam, at a fraction of the price | One-time Pro licence; Studio seats later | Steady revenue, low churn |
| **4. Marketers / brand teams** | Brand kit, variant builder (hooks × ratios), batch export | Studio subscription per seat | Highest revenue per user; needs features not built yet (brand kit, variants) |
| **5. Non-English creators** (10 interface languages, offline captions + translation) | Few good editors work fully in Hindi, Urdu, Arabic, Indonesian…; offline matters where data is costly | Regional pricing | Underserved and growing; low marketing cost per user |

## 3. Business model

The promise that must never break: **nothing already on a timeline is ever blocked from export, and on-device AI is never metered.** Revenue comes from three places:

| Tier | Price **(assumption)** | Includes |
| --- | --- | --- |
| **Free** | $0, no account | Full editor, all on-device AI (captions, auto-edit, eraser, background removal, reframe, shorts, translation), any resolution, no watermark |
| **Pro** (desktop) | **$79 one-time** (1 year of updates, keeps working forever), or $7/month | The pro-tool layer: multicam, ProRes/DNxHR, HDR/log, curves/wheels/scopes/colour match, tracking, XML/EDL interchange, natural voices pack, batch export |
| **Studio** | ~$20/seat/month | Brand kits, variant builder, team sharing, Keepframe Sync, priority support |
| **Cloud packs** | pay per use, price shown before running | Generative B-roll, ageing, AI dubbing, prompt-to-edit. Cloud cost + margin; a failed job is free |

Why a **one-time Pro licence**: it is the clearest contrast with credit-based apps and matches what editors already accept (Final Cut $299, Resolve Studio $295 one-time). Pro gates *using* a pro tool, never *exporting*: open an old project without Pro and it still exports.

**Regional pricing:** set prices per country by purchasing power (e.g. India, Pakistan, Indonesia, Brazil at roughly 30–50% of the US price) **(assumption)**. Use a merchant-of-record payments provider (Paddle or Lemon Squeezy), which handles VAT and sales tax and regional pricing for a solo founder.

## 4. Go-to-market

**Launch order:** desktop (macOS + Windows) first. It's built, signed and tested. Mobile follows once it has captions, auto-edit and reframe.

Channels, cheapest first:
1. **Search: "CapCut alternative", "Descript alternative", "edit podcast offline", "free video editor no watermark".** Comparison pages that are honest (state what Keepframe doesn't do yet). One page per language, using the 10 translations.
2. **Proof videos:** 30–60 s before/after clips of auto-edit, long-to-short, multicam, magic eraser. Posted as Shorts/Reels/TikToks *made in Keepframe* (the product is the ad).
3. **Communities:** r/podcasting, r/NewTubers, r/VideoEditing, r/editors, podcast Discords. Show, don't pitch; answer "which editor" threads.
4. **Creator affiliates:** 30% of first-year revenue for YouTubers who teach editing; free Pro licences for reviewers.
5. **Launch days:** Product Hunt, Hacker News ("Show HN: an offline AI video editor"), AlternativeTo listings.
6. **Templates and caption styles as shareable files:** users share them, which brings in new users.

**Activation metric:** a new user exports a video within 15 minutes. Everything in onboarding serves that (sample project, "What are you making?" entry).

## 5. Unit economics (illustrative, all assumptions)

- **Marginal cost per free user ≈ $0**: AI runs locally; downloads served from GitHub releases. Main fixed costs: Apple developer ($99/yr), Windows code-signing certificate (~$200–400/yr), domain, payments fees (~5% + $0.50 per sale with a merchant of record), support time.
- **Example year 1:** 50,000 downloads → 2.5% buy Pro at a blended ~$60 (regional pricing) = **~$75k**; plus 100 Studio seats × $240 = $24k. Treat this as a shape, not a forecast: the conversion rate is the number to measure first.
- **Cloud features** priced at cost × 2–3, so they can't lose money; shown before running.

## 6. Moats (what's hard to copy)

1. **On-device AI at zero marginal cost.** Cloud-first competitors can't match "unlimited and free" without losing money on every user.
2. **Trust as a brand:** no credits, no lock-in, no upload, written promises. CapCut's model makes this hard for them to copy.
3. **Breadth in one app:** CapCut-style speed plus pro tools (multicam, colour, ProRes, HDR) plus offline captions in 99 languages and translation.
4. **Languages:** a full RTL-aware interface in 10 languages, plus offline caption translation, from day one.

Honest weakness: features can be copied, and DaVinci Resolve is free and powerful. The defence is **speed for creators** (Resolve is slow to learn) and the trust brand, not any single feature.

## 7. Risks and what to do about each

| Risk | Mitigation |
| --- | --- |
| **Looks like a CapCut clone** (trade dress, copied assets) | Already rebranded with original name, palette, icons and copy (`brand.md`); keep every asset original; before launch, a lawyer reviews UI similarity and the name's trademark checks |
| **Licences** | LGPL-only ffmpeg ✅; espeak-ng (GPL) shipped as a separate downloaded program with source links; H.264/HEVC/AAC through OS encoders or licensed builds; get one legal review of the full licence list before selling |
| **Music and AI rights** | Only CC0 or properly licensed music with licence records; consent prompts for face/voice features; no AI likeness of real people without consent |
| **Free tools are "good enough"** (CapCut, Resolve, Clipchamp) | Lead with the wedge (podcasters, privacy, no-hostage exports), not feature lists |
| **Solo-founder support load** | Self-serve docs per feature, in-app "report a problem" with logs, a community forum; Studio tier funds paid support |
| **Platform rules** (App Store fees, social-posting APIs) | Desktop direct sales first; mobile stores later; official APIs only for posting (YouTube first) |
| **Positioning built on thin review evidence** | Validate in the first 90 days (below) before scaling spend |

## 8. First 90 days

| When | Do | Success looks like |
| --- | --- | --- |
| **Weeks 1–3** | Landing page + waitlist with the promise; 10 interviews with podcasters/YouTubers; collect 100+ real reviews of CapCut/Descript to confirm the pains | 500 waitlist sign-ups; 5+ interviewees say "I'd pay for this" about the same feature |
| **Weeks 4–6** | Private beta (100–300 users), free; measure activation and crashes; fix the top 10 issues | 60% export within 15 min; crash-free sessions > 99% |
| **Weeks 7–9** | Turn on Pro (one-time + monthly) with regional pricing; affiliate programme; 20 proof videos | 2%+ of active users buy; refund rate < 5% |
| **Weeks 10–13** | Public launch (Product Hunt, Show HN, comparison pages in 10 languages); start Studio pilots with 3 small agencies | 10k downloads; first Studio customers |

## 9. Numbers to watch every week

Downloads → **activation** (first export) → **week-4 retention** → **Pro conversion** → refund rate → support tickets per 100 users → cloud gross margin. Decide pricing changes only from these, after 4+ weeks of data.

## 10. Decisions only you can make

1. Pro as **one-time + monthly** (recommended) vs subscription only.
2. Which wedge to lead the launch with: **podcasters** (recommended) or CapCut refugees broadly.
3. Company and legal setup in your country, and a legal review of licences, the name and the UI before selling.
4. How much of your own time goes to support vs building, and whether to hire a part-time community/support person after launch.
