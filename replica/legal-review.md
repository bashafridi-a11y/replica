# Keepframe: legal risk review (a brief for your lawyer)

Date: 2026-12-02. **This is not legal advice.** It's a fact-based review of the app as built, from its code, its third-party parts and their published licences, written so a lawyer can confirm or correct it quickly. Laws differ by country; tell your lawyer where your company is and where you'll sell.

Status key: ✅ handled · 🔧 fixed in this review · ⚠️ needs a decision or a lawyer · ❌ must be done before selling.

## 1. Summary: the 12 things that matter most

| # | Issue | Risk | Status |
| --- | --- | --- | --- |
| 1 | **7 of the 15 natural voices were trained on data that may not be used commercially, or whose licence is unknown** (CC BY-NC-SA, Blizzard licence, "unknown") | High: copyright/licence breach | 🔧 removed; only CC0 / Unlicense / CC BY voices are offered, with credits |
| 2 | **espeak-ng is GPL-3.0** and Keepframe publishes a macOS build of it (with Piper) | Medium: GPL obligations | 🔧 shipped as a separate downloaded program, not in the installer; CI now attaches the exact source to the release. ⚠️ lawyer to confirm the separate-program reading |
| 3 | **Trademark clearance for "Keepframe" not done** (USPTO, EUIPO, WIPO, stores, domain all "to run") | High: forced rebrand later | ❌ run the searches; a trademark lawyer's clearance before spending on the name |
| 4 | **Look and feel modelled on CapCut** (trade dress, UI copying) | Medium | ✅ rebranded, original assets and copy. ⚠️ have the lawyer compare screenshots side by side |
| 5 | **Video format patents**: H.264, AAC, HEVC, ProRes, DNxHR | Medium | 🔧 on macOS and Windows the app now uses the system's own H.264 and AAC encoders first (patents licensed by Apple/Microsoft); our OpenH264 copy is a last resort. ⚠️ see §3 and §10 for what remains |
| 6 | **The AI eraser model (LaMa)**: code and weights Apache-2.0, but trained on Places365, whose terms are for non-commercial research | Medium (grey area) | 🔧 switched off in the app (can't be chosen or downloaded); Fill and Clean plate, our own code, remain. Can be switched back on (`researchModelsAllowed` in `app/electron/inpaint.ts`) if a lawyer clears it or a model trained on commercially usable data replaces it |
| 7 | **EU AI Act, Article 50** (transparency for AI-generated or manipulated audio/video, applies from 2 August 2026) | Medium | 🔧 exports that use a synthetic voice or AI edits now say so in their metadata. ⚠️ ask whether signed C2PA content credentials are also needed |
| 8 | **Face and body processing** (retouch, body shape, tracking, background removal): biometric-data laws (GDPR art. 9, Illinois BIPA) | Low–Medium | ✅ everything runs on the user's device and Keepframe receives nothing. ⚠️ privacy policy must say so; consent wording for features that change how people look |
| 9 | **No privacy policy, terms of use, EULA or refund policy yet** | High: required by stores, payment providers and law | ❌ write and publish them (§7) |
| 10 | **Credits for CC BY material** (translation models, 3 voices) must be visible to users | Low | 🔧 in `resources/LICENSES/THIRD-PARTY.md` and on screen: Settings → Licences and credits. **These notices must stay**: removing them would break the licences |
| 11 | **"Dolby Vision" in the HDR menu**, although only the HDR10 base picture is handled | Low–Medium: trademark and misleading claim | 🔧 renamed "HDR (PQ / HDR10)" |
| 12 | **Competitor names** in keyboard presets ("Premiere", "Final Cut"), camera log names (Sony, ARRI, Apple, Panasonic) and future comparison pages | Low | 🔧 trademarks notice added to Licences and credits. Keep comparisons truthful and dated |

## 2. Copyright licences of every third-party part

**Inside the installer** (all listed in `resources/LICENSES/THIRD-PARTY.md`):

| Part | Licence | What it requires | Status |
| --- | --- | --- | --- |
| Electron, Chromium, Node.js | MIT / BSD | keep notices | ✅ (Electron includes its own credits file) |
| FFmpeg (LGPL-only build) | LGPL-2.1+ | separate program, user can replace it, source of our build available | ✅ build script refuses GPL parts. ⚠️ publish the ffmpeg source/config you ship (a link in the notices) |
| OpenH264 (compiled into ffmpeg) | BSD-2 (copyright) | notice | ✅. Patents: see §3 |
| whisper.cpp + Whisper base model | MIT | notice | ✅ |
| pocketsphinx + en-US model | BSD-2 | notice | ✅ |
| MediaPipe models (segmenter, face, pose) | Apache-2.0 | notice | ✅ |
| onnxruntime-node / -web | MIT | notice | 🔧 added |
| @huggingface/tokenizers | Apache-2.0 | notice | 🔧 added |
| React, Zustand, Immer | MIT | notice | ✅ |
| Fonts (Inter, Montserrat, Noto…) | SIL OFL 1.1 | ship the licence; don't sell the fonts alone | ✅ |
| Keepframe's own templates, stickers, LUTs, icons | yours | – | ✅ made for the app |

**Downloaded on first use** (not in the installer):

| Part | Licence | Notes |
| --- | --- | --- |
| Larger/smaller Whisper models | MIT | ✅ |
| LaMa AI eraser model | Apache-2.0 (code and weights) | ⚠️ training data (Places365) terms are research-only; see item 6 |
| OPUS-MT translation models | **CC BY 4.0** | 🔧 credit added (Tiedemann & Thottingal, University of Helsinki) |
| Piper program | MIT | ✅ |
| espeak-ng (inside Piper) | **GPL-3.0** | 🔧 separate program; source attached to the release |
| Piper voices (8 offered) | MIT model + dataset CC0 / Unlicense / CC BY 4.0 | 🔧 non-commercial and unknown-licence voices removed; CC BY voices credited |

Voices removed, and why (from each voice's model card): en_US Lessac (Blizzard 2013 licence), en_US Ryan and hi_IN Pratham (CC BY-NC-SA 4.0), it_IT Paola and ar_JO Kareem (licence not stated), zh_CN Huayan and ru_RU Irina (licence "Unknown"). If you want US English, Hindi, Arabic, Italian, Mandarin or Russian natural voices, look for voices with permissive data (for example, LJSpeech is public domain), or license voices from a vendor.

## 3. Patents (separate from copyright, often missed)

| Format | How Keepframe uses it | The question for the lawyer |
| --- | --- | --- |
| **H.264 encoding** | Hardware encoders (VideoToolbox on Mac, Media Foundation on Windows), else OpenH264 compiled into our ffmpeg | Hardware/OS encoders are licensed by Apple/Microsoft for their users. **Cisco pays the H.264 patent royalties only for OpenH264 binaries downloaded from Cisco**, not for a copy compiled into our own build. Options: download Cisco's binary at first use, rely only on OS encoders, or take an Access Advance / Via LA licence |
| **H.264/HEVC decoding** | Chromium (inside Electron) and ffmpeg | Usually treated like the encoding question; ask |
| **HEVC encoding** | Only where the computer has a hardware HEVC encoder | Covered by the OS/hardware vendor's licence in most readings; ask |
| **AAC** | ffmpeg's built-in AAC encoder | Many AAC patents have expired, not all; the Via LA AAC pool still licenses it. Low risk, ask |
| **ProRes** | ffmpeg's `prores_ks` encoder (not Apple's) | Apple licenses ProRes to companies; ffmpeg's encoder is a reimplementation. Widely used, but a commercial-use question: ask, or label it "ProRes-compatible" |
| **DNxHR** | ffmpeg's encoder | Avid's format; similar question |

## 4. Trademarks and look-alike risk

- **Name:** "Reely" was rejected after a conflict was found (`brand.md`). "Keepframe" has **not** been searched in any trademark office, store or domain registry. ❌ Run them (USPTO classes 9 and 42, EUIPO/TMview, WIPO, your home country, App Store, Google Play, domain). Then a trademark lawyer's clearance, then register the mark in your main markets.
- **UI:** layout conventions (timeline at the bottom, inspector on the right) are common to all editors and not protectable on their own. What matters is distinctive combined trade dress, plus copied assets, icons and wording. Keepframe uses its own palette, logo, icons and wording, and the brand sweep tool checks for leftovers. ⚠️ Show the lawyer side-by-side screenshots.
- **Marketing:** you may name competitors to compare truthfully ("works like CapCut, runs offline"). Don't use their logos, don't imply endorsement, and date every comparison.
- **Third-party marks inside the app:** Premiere/Final Cut keymap names, camera log names, "HDR10". Descriptive, compatibility use. 🔧 "Dolby Vision" removed. ⚠️ Add a notice: "All trademarks belong to their owners; Keepframe is not affiliated with them."

## 5. Privacy and data

Facts from the code:
- **No accounts, no analytics, no crash reporting, no telemetry.** Projects and media stay on the computer.
- The app connects to the internet **only when the user asks it to download something**: Whisper models and translation models (huggingface.co), the AI eraser model (huggingface.co), Piper (github.com) and voices (huggingface.co). Nothing is uploaded.
- Face and body landmarks, background masks, speech transcripts and the speech index are computed and stored **locally** in the project folder.
- Voice-over recording uses the microphone only while the recording panel is open (macOS asks for permission).

What this means:
- GDPR and similar laws mostly bite when **you** process personal data. Here the user's own device does it, so the risk is low. You still need a privacy policy that says exactly this, lists the downloads, and covers your website, payments and support email.
- **Biometric laws** (BIPA, GDPR art. 9) concern collecting biometric identifiers. Local processing that you never receive is low risk, but get the lawyer to confirm the policy wording.
- **Future cloud features** (AI video, dubbing, YouTube posting, sync) change this completely. They'll need a data processing agreement with each provider, explicit consent before upload, a retention policy, and an updated privacy policy. Google requires a published privacy policy and app verification for YouTube upload access.

## 6. AI-specific obligations

- **EU AI Act, Article 50** (from 2 August 2026): providers of AI systems that generate synthetic audio, image or video must mark outputs in a machine-readable way, and deepfake content must be disclosed. Affected Keepframe features: natural voices and system voices (synthetic speech), the AI eraser (altered video), face retouch, body shape and ageing (altered people), and future AI video and avatars. ⚠️ Ask whether a desktop tool counts as the "provider" here. A practical answer is C2PA content credentials or metadata on exports that used these features, plus an "AI-edited" note.
- **Consent and misuse:** add a one-time notice on face/body/voice features: "Only edit people who agree to it. Don't use this to deceive." Ageing and voice cloning (planned) need explicit consent steps; they are already planned that way.
- **Voices of real people:** the voice datasets' licences (CC0 / CC BY) cover the recordings. Avoid marketing a voice as a named real person's endorsement.

## 7. Documents you need before selling

| Document | Why | Notes |
| --- | --- | --- |
| **Privacy policy** | Required by law, by Apple, by Google, by payment providers | Short and true: §5 facts |
| **Terms of use / EULA** | Licence to use the software, warranty disclaimer, liability limits, acceptable use (no illegal or deceptive content) | Include the "you own your exports" promise as a commitment |
| **Refund policy** | Consumer law; EU 14-day withdrawal right for digital content unless the buyer consents to immediate delivery and acknowledges losing it | Your merchant of record (Paddle / Lemon Squeezy) has templates and handles the checkout wording |
| **Open-source notices** | Licence compliance | ✅ in the app (`LICENSES/THIRD-PARTY.md`); add About → Credits |
| **Company setup and tax** | Selling abroad: VAT/GST, sales tax | A merchant of record handles collection; you still need a company/registration in your country |
| **Export compliance answer** | Apple asks about encryption | The app uses only standard HTTPS: usually the "exempt" answer; confirm |

## 8. Questions to give your lawyer

1. Is running espeak-ng (GPL-3.0) as a separate downloaded program, with source provided, acceptable for a closed-source paid app?
2. Can we sell the AI eraser using LaMa weights trained on Places365, or should it be limited to non-AI modes?
3. H.264: is our OpenH264-in-ffmpeg build acceptable, or should we switch to Cisco's binary or OS encoders only? Same for AAC, ProRes and DNxHR.
4. Do we count as a "provider" under the EU AI Act Article 50 for voices, retouch and eraser outputs, and what marking satisfies it?
5. Trademark clearance and registration for "Keepframe" in our markets.
6. Trade-dress review: side-by-side with CapCut.
7. Review the privacy policy, terms/EULA and refund policy drafts.
8. Comparative advertising rules in our main markets.

## 9. Changed in this review (commit on `claude/lucid-wozniak-m6falz`)

- Natural voices limited to 8 commercially-licensed voices (`app/electron/piper.ts`), with dataset licences recorded per voice.
- Credits added for OPUS-MT (CC BY), onnxruntime-node, tokenizers, Piper, espeak-ng and the CC BY voices (`app/resources/LICENSES/THIRD-PARTY.md`).
- "Dolby Vision" removed from the HDR menu.
- The Piper release now includes the exact corresponding source (`.github/workflows/piper.yml`).

## 10. Patent licences: who to contact (only you can sign these)

Using the H.264 and AAC encoders built into macOS and Windows needs **no application**: Apple's and Microsoft's licences cover their built-in codecs for their users. What's left, and where to go:

| What | Who holds the licences | When you need it | Notes |
| --- | --- | --- | --- |
| **H.264 / AVC** (any H.264 not done by the OS: our OpenH264 fallback, mainly Linux; decoding inside Electron/Chromium) | **Via LA** (formerly MPEG LA), via-la.com → AVC/H.264 programme | Before selling, if you keep the OpenH264 fallback or ship Linux | Their published terms have had a royalty-free tier for low annual volumes; check the current schedule. Alternative: ship without OpenH264 on Linux, or have the app download **Cisco's own OpenH264 binary** (openh264.org), which Cisco's licence already covers |
| **AAC** (ffmpeg's encoder, used on Linux and when the OS one is missing) | **Via LA** → AAC programme | If you keep ffmpeg's AAC encoder | Mac/Windows now use the OS encoder first |
| **HEVC / H.265** | **Access Advance** (accessadvance.com) and **Via LA** (HEVC/VVC programme) | Only if you encode HEVC yourself | Keepframe only uses hardware/OS HEVC encoders |
| **ProRes** | **Apple** (ProRes licensing programme, via Apple's ProRes developer page) | Before advertising "ProRes export" | ffmpeg's `prores_ks` is an independent reimplementation; ask the lawyer, or call it "ProRes-compatible" |
| **DNxHR** (SMPTE VC-3) | **Avid** | Same question as ProRes | |
| **VP9 / AV1** | Royalty-free from Google/AOMedia; Sisvel runs a separate pool claiming patents | Only if you add these formats | |

Also required before selling, from Apple and Microsoft (these are accounts, not patent licences):
- **Apple Developer Program** ($99/year): signing and notarising the macOS app (already set up in the release workflow) and the iOS app.
- **Windows code signing**: a certificate from a certificate authority, or Microsoft's Trusted Signing (Azure) service; plus a **Microsoft Partner Center** account if you publish in the Microsoft Store.
- **Google Play Console** ($25 once) for Android.

## 11. Posting to YouTube (YouTube API Services)

Built: sign-in with Google (Desktop app OAuth client, loopback + PKCE, only the `youtube.upload` permission), resumable uploads, encrypted sign-in storage, and Disconnect revokes access at Google. The made-for-kids answer is required before uploading, and AI-generated or AI-altered videos are flagged with YouTube's `containsSyntheticMedia` setting.

Before launch (YouTube API Services Terms of Service and Developer Policies; check the current versions):
- **Privacy policy** must say what Keepframe does with YouTube data (it only uploads the video the person chose, keeps nothing else), link to the **Google Privacy Policy** (policies.google.com/privacy), and explain how to revoke access (Disconnect in Keepframe, or Google Account → Security → Third-party access).
- **Terms of use** must tell users they're bound by the **YouTube Terms of Service** (youtube.com/t/terms) when they post.
- **OAuth verification** of the `youtube.upload` permission (sensitive scope): homepage, privacy policy, demo video, verified domain. Until then the app stays in Testing: only listed test users, and sign-ins expire after 7 days.
- **Quota**: 10,000 units/day by default; an upload costs about 1,600. More needs Google's YouTube API compliance audit.
- **Client secret**: kept as the `YOUTUBE_CLIENT_SECRET` repository secret and added to the app at build time. Google treats desktop-app secrets as not truly confidential, but it is never committed to the repository.
