# Keepframe: pre-launch legal risk assessment

Date: 2026-12-09.

> **Disclaimer.** This is general information prepared from the Keepframe codebase and public sources, to help you brief a qualified lawyer. It is **not legal advice** and creates no lawyer–client relationship. Laws differ by country and change often. Have a licensed lawyer in each jurisdiction where you'll incorporate and sell confirm every point before you rely on it.

## App profile (filled from the code; confirm the bracketed items)

| Item | Keepframe today |
| --- | --- |
| Platforms | **Desktop**: macOS, Windows, Linux (Electron). **Mobile**: iOS and Android (Expo, basic editor) |
| Core features | Timeline editing (magnetic main track, multiple tracks, trim/roll/slip/slide), keyframes and speed curves, transitions, filters, LUTs, colour grading (curves, wheels, scopes, colour match), HDR/log conversion, text and animated captions, auto-captions (Whisper, offline), caption translation (offline), auto-edit and silence removal, long-to-short clips, beat-synced montage, multicam, object tracking with blur/pin, background removal, face retouch and body shape, text-to-speech (system and Piper voices), voice-over recording, ProRes/DNxHR/H.264/HEVC export, share helper, direct YouTube upload |
| Audience | Creators and podcasters first; small agencies and marketing teams later (`replica/business.md`) |
| Jurisdictions | **[Your country of residence and incorporation]**; selling worldwide, with the US and EU as main markets |
| Monetisation (planned) | Free tier (no watermark, unlimited on-device AI); Pro one-time purchase or subscription; Studio per-seat subscription; pay-per-use cloud packs |
| Codecs | FFmpeg 7.1 (LGPL-only build) run as a separate program; OS encoders first (VideoToolbox, Media Foundation); OpenH264 compiled into FFmpeg as fallback; FFmpeg's own AAC, ProRes and DNxHR encoders; Chromium (Electron) decoders for preview |
| Open source | Electron, React, React Native/Expo, onnxruntime, MediaPipe, whisper.cpp, pocketsphinx, Piper + espeak-ng (GPL, separate download); full list in `THIRD_PARTY_NOTICES.md` |
| Bundled assets | 13 fonts (SIL OFL; Permanent Marker Apache-2.0); original icons, templates, transitions, effects; **no music, sound effects, stock footage or LUTs bundled** |
| AI / cloud | All AI runs **on the device**; no upload of user media to any Keepframe server (there is none) |
| Social | No importing or downloading from YouTube, TikTok or Instagram. Export: share helper opens platform upload pages; direct upload to the user's own YouTube channel via the official API |

---

## Risks ranked by urgency

| Rank | Risk | Why it ranks here |
| --- | --- | --- |
| 1 | **No Terms of Service / EULA / Privacy Policy** | Required by Apple, Google, Google OAuth verification and payment providers; your main liability shield against users |
| 2 | **Trademark: "Keepframe" uncleared**; "Keyframe"-named video apps exist | A cease-and-desist or store takedown after launch means a forced rebrand |
| 3 | **Entity and IP ownership not set up** (developer accounts, IP assignment) | Personal exposure; the IP may not sit in the company; App Store accounts are hard to move later |
| 4 | **Codec patents** for H.264/HEVC/AAC paths not covered by the OS; ProRes/DNxHR | Patent pools and licensors send demand letters once products have revenue |
| 5 | **Look-alike to CapCut** (trade dress; Apple guideline 4.1 "copycats") | Store rejection and unfair-competition claims |
| 6 | **YouTube API terms** (verification, policy texts, quota) | Google can revoke API access |
| 7 | **Biometric and AI-content rules** (face retouch, tracking, synthetic voices) | Low while on-device; becomes high the moment any of it runs in the cloud |
| 8 | **Copyleft obligations** (FFmpeg LGPL source offer; espeak-ng GPL) | Manageable, but enforcement notices happen when source isn't offered |
| 9 | **UI/feature patents** (magnetic/anchored timelines, gestures) | Unlikely but costly; mostly a non-practising-entity risk |
| 10 | **User content and DMCA** | Low for a local editor that doesn't host or download; rises with any cloud sharing or music library |

---

## 1. Trademarks and brand collisions (high priority)

**What's out there** (quick public search on 2026-12-09; not a clearance search):
- **No app named exactly "Keepframe"** turned up in that search.
- **Keepsake Frames** (iOS, Keepsake Inc.): photo printing and framing. Different goods; similar "Keep-/Frame" impression.
- **"Keyframe"-named products in video**: *KeyFramify*, listed as "Keyframe Video Editor" (iOS); *Keyframe Video*, an AI clipping app (iOS); *Keyframes Studio*, a browser-based video editor for creators; *Key/Frame*, video still extraction (iOS).
- A **US registration for the word mark KEYFRAME** (Reg. No. 2829002, class 41, registered and renewed). The owner and goods weren't visible in the summary, so check the USPTO record.
- You mentioned "Keepframe" browser extensions and replay tools. They didn't appear in this search, so check the Chrome Web Store and GitHub directly.

**The standard.**
- **US (USPTO and courts: "DuPont" factors):** the main questions are how similar the marks are in sight, sound and meaning, and how related the goods or services are. Other factors include the trade channels, how careful buyers are, how strong the earlier mark is, and any actual confusion.
- **EU (EUIPO):** a "global assessment" of visual, aural and conceptual similarity together with the similarity of the goods.
- **Software classes:** **Class 9** covers downloadable software and apps. **Class 42** covers SaaS and online non-downloadable software. **Class 41** covers entertainment and education services, so a class-41 KEYFRAME registration is less directly related, but check what it covers.

**Applied to Keepframe:**
- *Keepframe* vs *Keyframe*: one letter apart, and very close when spoken ("keep" / "key"). Both are used for video editing software, so the goods are identical, and buyers (creators downloading apps) take little care. **That combination is the classic confusion risk.**
- Mitigating factor: "keyframe" is a **descriptive or generic term** in video editing, so nobody can monopolise it for video software. That weakens "Keyframe"-named apps' rights, but it doesn't make a near-identical spelling safe. A user who searches "Keyframe" and finds Keepframe is the exact scenario a complaint would cite.
- Against *Keepsake Frames*: different goods (printing services), weaker overlap, but don't use framing or printing imagery.

**How a cease-and-desist or store takedown happens:**
- A rights holder sends a demand letter.
- Or they file Apple's App Store dispute form or Google Play's trademark complaint. Both platforms can remove a listing on a credible trademark complaint while you dispute it.
- Using a rival's name in your App Store keywords or ads (Apple guideline 2.3.7) invites the same.

**Steps:**
- Get a **professional clearance search and written opinion** before spending more on the brand: USPTO (classes 9, 42, 41), EUIPO/TMview, WIPO Global Brand Database, your home country's IP office, App Store, Play, Chrome Web Store, domains and social handles.
- If cleared, **file early**: a US intent-to-use application and an EU trade mark, or the Madrid system from your home filing; classes 9 and 42, plus 41 if you'll offer tutorials or community.
- Use a **distinctive logo and visual identity** (already done); never pun on "keyframe" in marketing.
- **Have a fallback name** shortlisted in case the search comes back red.

## 2. Video codecs, patents and open-source licensing (critical for video editors)

**FFmpeg: LGPL vs GPL**
- **LGPL-2.1** (FFmpeg's default build) lets a closed-source app use FFmpeg if you:
  - keep it a separately replaceable component (dynamic library or separate program);
  - ship the LGPL text and copyright notices;
  - provide the FFmpeg source you used (and your changes to it);
  - don't forbid users from replacing it (for linked libraries, also allow reverse engineering for debugging).
- **GPL** (FFmpeg built with `--enable-gpl`, which **x264, x265 and vid.stab** require) makes the **combined program** subject to the GPL when you distribute it. If your app links to it, the practical result is that you must offer your app's source under the GPL. **Never ship x264/x265 in a closed app.**
- **Keepframe today:** FFmpeg is built LGPL-only (`--disable-gpl --disable-nonfree`; the build fails otherwise) and runs as a **separate program**. That is the safest pattern.
  - Remaining action: publish or attach the **exact FFmpeg source and build script** with each release, or keep a written offer valid for 3 years.
  - **espeak-ng (GPL-3.0)** ships only inside the separately downloaded voice program, with its source attached. Have counsel confirm the "separate program" view; the alternative is to use only the OS voices.

**Codec patent pools** (separate from copyright; open-source code doesn't come with patent licences):
- **H.264/AVC:** licensed through **Via LA** (MPEG LA merged into Via Licensing in 2023). Encoder/decoder products have historically had a royalty-free tier for low annual volumes, with per-unit royalties above it. **Cisco's OpenH264 binaries** come with Cisco-paid coverage, but **only when the user downloads Cisco's own binary**. Keepframe compiles OpenH264 into FFmpeg, so that coverage doesn't apply.
- **H.265/HEVC:** several pools (**Access Advance**, **Via LA**, **Avanci Video**) plus holders outside any pool; historically the most litigious codec. Keepframe encodes HEVC only through hardware/OS encoders.
- **AAC:** Via LA pool; many patents have expired, not all.
- **ProRes** (Apple) and **DNxHR** (Avid): FFmpeg's encoders are independent reimplementations. Use and marketing of the names raise patent and trademark questions. License, or describe as "ProRes-compatible", per counsel.
- **Relying on OS encoders and decoders** (VideoToolbox on Mac/iOS, Media Foundation on Windows, MediaCodec on Android) is the common, lower-risk route. The OS vendor holds pool licences for its codecs, though the scope (for example, whether it covers third-party app distribution) should be confirmed by counsel. **Keepframe now prefers OS encoders on Mac and Windows.** The exposed paths are Linux, the OpenH264/AAC fallbacks, and Chromium's built-in H.264/AAC decoders inside Electron.
- **Royalty-free alternatives:** VP9 and AV1 (AOMedia) are royalty-free from their developers, but Sisvel runs pools claiming patents on them. Royalty-free is not the same as risk-free.

**UI and feature patents:**
- Video-editing interfaces have been patented. Apple, for example, has filed patents on Final Cut Pro X-era timeline concepts (trackless/"magnetic" timelines, anchored or connected clips). **Keepframe's main track is magnetic** (clips pack together automatically), which is worth a targeted freedom-to-operate search.
- **Keyframe interpolation**, easing curves and gesture scrubbing are decades old, so there is lots of prior art and they are hard to assert as novel. Specific UI implementations can still be claimed, though.
- The realistic risk is a **non-practising entity's demand letter** once you have revenue.
- Mitigations: a targeted freedom-to-operate search on your signature features; don't copy a competitor's distinctive interactions pixel-for-pixel; keep dated design records; consider IP-infringement insurance once revenue justifies it.

## 3. Copyrights, built-in media and user content

**Bundled assets:**
- **Fonts:** SIL OFL lets you embed and redistribute them commercially; you can't sell the fonts on their own. Ship the licence and copyright lines (done in `THIRD_PARTY_NOTICES.md`). **Permanent Marker is Apache-2.0**, also fine with notice. **Never bundle system fonts** (Helvetica, Segoe UI, SF) or "free for personal use" fonts.
- **Music and SFX:** none bundled today. If you add a library:
  - only **CC0** or **commercially licensed** tracks, with a licence record per file (source, licence, date, proof);
  - from Freesound, **exclude CC BY-NC**, and show CC BY attribution;
  - Jamendo's catalogue needs **Jamendo Licensing** for commercial use;
  - beware Content ID claims: a "royalty-free" track registered with Content ID by someone else will trigger claims on users' uploads;
  - your licence must cover **sublicensing to users** for use in their videos.
- **Transitions, effects, templates, stickers, LUTs:** Keepframe's are original code and presets. Don't import packs from other editors, and don't name presets after competitors' branded looks.
- **AI models and voices:** model weights and voice datasets carry their own licences (done: only commercially usable voices are offered; the research-only AI eraser model is switched off).

**User content and DMCA:**
- Keepframe edits files **on the user's device**; it doesn't host, stream or share content. So the **DMCA §512 hosting safe harbour mostly doesn't apply**, and doesn't need to.
- The relevant doctrines for a tool maker are **contributory and inducement liability**:
  - *Sony v. Universal*, the "Betamax" case: a tool capable of substantial non-infringing uses isn't liable just because some users infringe.
  - *MGM v. Grokster*: you can be liable if you **induce** infringement.
- **Practical rules:**
  - **No downloading or ripping** from YouTube, TikTok or Instagram. Keepframe has none; keep it that way, since such features also break those platforms' terms and the app stores' rules.
  - Don't market "use any song" or show copyrighted films in your ads or tutorials.
  - Terms of Service should say:
    - the user owns, or has rights to, everything they import;
    - Keepframe doesn't police content;
    - users must follow the platforms' terms;
    - users indemnify you for their content;
    - a licence-termination right for abuse.
- **If you later host anything** (cloud projects, share links, a template marketplace, a music library with uploads):
  - register a **DMCA designated agent** with the US Copyright Office (the fee is small);
  - publish a notice-and-takedown and **repeat-infringer policy**;
  - in the EU, the **Digital Services Act** notice-and-action rules apply to hosting services.

## 4. Data privacy and biometric laws

**On-device vs cloud is the deciding factor:**
- **Illinois BIPA** applies to a private entity that "collects, captures, purchases, receives through trade, or otherwise obtains" biometric identifiers, which include *face geometry*. It requires:
  - written notice and a written release before collection;
  - a public retention and destruction policy;
  - no profiting from the data.
  - Statutory damages run **$1,000 per negligent / $5,000 per intentional violation**; a 2024 amendment limits recovery to one violation per person.
- **Keepframe today:** face landmarks are computed **and stay on the user's device**; you never obtain them. That's a strong position, though not a guaranteed exemption, since plaintiffs have tested on-device theories.
  - Still advisable: say it plainly in the privacy policy; a one-time notice before face features ("only edit people who agree"); no telemetry of biometric data.
- **If any face, voice or body processing moves to the cloud** (planned AI video, avatars, ageing, dubbing):
  - get BIPA-style written consent, a retention schedule and a vendor DPA;
  - GDPR Art. 9 explicit consent where biometric data is used to identify people;
  - a DPIA;
  - also check Texas (CUBI), Washington and Colorado biometric rules, and state laws on voice cloning and digital replicas.
- **GDPR:** for purely local processing, the developer generally isn't a "controller" of the user's footage, and private users often fall under the household exemption. Your website, payments, support and any cloud feature **are** your processing. Add the **EU AI Act Art. 50** transparency duties for synthetic or manipulated media (from 2 August 2026). Keepframe already labels exports and sets YouTube's synthetic-content flag; ask counsel whether signed C2PA credentials are needed.
- **Your home country:** check its data-protection and cyber-crime laws, especially if you'll process data there later. Many countries have new or draft data-protection laws.

**Documents needed before launch:**
- **Privacy Policy:** facts in `replica/data-flow-for-counsel.md`, including YouTube/Google requirements and the spell-check dictionary download.
- **Terms of Service / EULA:** licence grant; acceptable use (no deepfakes of non-consenting people, nothing unlawful); user content warranty and indemnity; your no-watermark/"you own your exports" promise; disclaimers and limitation of liability; governing law and disputes; the YouTube Terms of Service reference.
- **Refund policy:** the EU 14-day withdrawal right for digital content, unless the buyer waives it at checkout.
- **Open-source notices:** done.
- **EU legal notice ("Impressum")** if required for your EU sales.
- **Website cookie notice** if you use non-essential cookies.
- **DPA template** for Studio (B2B) customers once cloud features exist.

## 5. App Store and platform compliance

**Apple App Store:**
- **5.2.3 (audio/video downloading):** apps must not save, convert or download media from third-party sources (YouTube, SoundCloud, Vimeo and so on) without explicit authorisation. Keepframe is compliant: no downloader.
- **4.1 (copycats):** don't mimic another app's UI, icon or name. The CapCut-like layout needs its own distinct look (palette, icons and layout are already original; confirm with screenshots).
- **2.3 / 2.3.7 (metadata):** no competitor names in keywords; screenshots must show the real app.
- **3.1.1 / 3.1.2 (payments):** digital unlocks on iOS must use in-app purchase where required. Subscriptions must state price, period, auto-renewal and cancellation before purchase. Since 2025, US rules on external purchase links have changed, so check the current guideline text before setting prices.
- **5.1.1:** privacy policy link, accurate privacy "nutrition" labels, a **privacy manifest** (Keepframe's mobile app still needs one), and **in-app account deletion** if you ever add accounts.

**Google Play:**
- The Intellectual Property and "unauthorised use" policies reject YouTube downloaders.
- Data safety form; billing policy (Play Billing for digital goods, with regional alternatives).
- Subscription disclosure rules; target API level deadlines.

**Desktop:** Apple notarisation (in place) and a Windows code-signing certificate. Store versions (Mac App Store, Microsoft Store) bring their own review rules.

**YouTube API:**
- OAuth verification of the `youtube.upload` scope.
- Privacy policy and terms text required by the YouTube API Services Terms.
- Quota limits.
- No storing or caching of YouTube data beyond what's allowed.

## 6. Business entity and liability shield

**Incorporate before you publish.** Apple and Google developer accounts, contracts, the merchant of record and the trademark should all be in the **company's** name. Apple needs a D-U-N-S number for an organisation account. Moving an app later from a personal to a company account is possible, but slow.

**Options** (choose with local counsel and an accountant):
- **Home-country company** (for example a private limited or single-member company). Cheapest locally, but check whether payment processors and app stores pay out there.
- **US LLC or Delaware C-corp** (often formed through Stripe Atlas or similar). Easier US payments and investor-friendly (a C-corp for venture funding). Brings US tax filings, possible US-source tax questions, and annual fees.
- **UK Ltd or an EU company.** Simple to run; good for EU VAT and merchant-of-record setups.

**IP assignment:** sign a founder IP assignment moving all code, designs, the brand and domains from you personally to the company. Do the same with any contractor. AI-assisted code is still assigned; keep records of your human direction.

**Keep the liability shield intact:**
- separate bank account;
- no mixing of personal and company money;
- contracts signed as the company;
- adequate capitalisation and the required annual filings.
- Officers can still be personally liable for infringement they personally direct, so the company isn't a licence to take IP risks.

**Insurance** once there's revenue: technology E&O / professional liability, cyber, and IP-infringement defence cover.

---

## Pre-launch legal checklist for Keepframe

**Brand**
- [ ] Professional trademark clearance search and written opinion for "Keepframe" (classes 9, 42, 41; US, EU, home country). Check "Keyframe"-named video apps and the US KEYFRAME registration (Reg. 2829002)
- [ ] File trademark applications (US intent-to-use, EU, home country; Madrid if useful)
- [ ] Buy the main domains and handles; keep competitor names out of store keywords

**Company**
- [ ] Form the company; open a business bank account
- [ ] Sign a founder (and contractor) IP assignment to the company
- [ ] Apple (D-U-N-S), Google Play and Microsoft developer accounts in the company's name
- [ ] Set up the merchant of record or payment processor in the company's name

**Legal documents**
- [ ] Privacy Policy (from `replica/data-flow-for-counsel.md`, with Google/YouTube clauses)
- [ ] Terms of Service / EULA, including acceptable use and consent for editing other people
- [ ] Refund policy and checkout wording (EU withdrawal waiver)
- [ ] Open-source notices shipped and visible ✅ (mobile: add a notices screen)
- [ ] EU legal notice if required; website cookie notice if needed

**Open source and codecs**
- [ ] Attach the exact FFmpeg source and build script to each release
- [ ] Counsel sign-off on espeak-ng (GPL) as a separately downloaded program
- [ ] Decide H.264/AAC coverage for Linux and fallbacks: Via LA licence, Cisco's OpenH264 binary, or OS-only encoders
- [ ] Decide ProRes/DNxHR: license, or rename to "-compatible"
- [ ] Freedom-to-operate search for the magnetic timeline and other signature features

**Content and AI**
- [ ] No downloading or ripping features, ever; marketing never encourages using copyrighted media
- [ ] Music library only with CC0 or commercial licences, records per file, Content ID check
- [ ] Consent notice for face, body and voice features; AI-content labelling ✅; C2PA decision
- [ ] Before any cloud AI: DPA, consent flows, retention policy, DPIA

**Stores and platforms**
- [ ] Apple: privacy manifest, nutrition labels, IAP/subscription disclosures, original screenshots
- [ ] Google Play: Data safety form, billing, target API level
- [ ] Google OAuth verification of YouTube upload; YouTube API policy compliance
- [ ] Windows code-signing certificate

**Before launch day**
- [ ] One lawyer review of this list, `replica/compliance-audit.md`, `replica/legal-review.md` and `THIRD_PARTY_NOTICES.md`
- [ ] Insurance quote (tech E&O / IP defence) once revenue is in sight

Sources (searched 2026-12-09): [Keepsake Frames on the App Store](https://apps.apple.com/app/id1034170018); [Key/Frame announcement](https://www.hackingwithswift.com/forums/app-announcements/key-frame-extract-the-best-frames-from-your-video-clips/29669/29697); [KeyFramify ("Keyframe Video Editor")](https://apps.apple.com/us/app/-/id6757753975); [Keyframe Video](https://apps.apple.com/app/id6763398040); [Keyframes Studio](https://sourceforge.net/app/keyframes-studio/web-app/); [KEYFRAME US trademark record (Justia)](https://trademarks.justia.com/763/12/keyframe-76312953.html).
