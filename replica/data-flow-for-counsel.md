# Keepframe: technical data-flow summary for counsel

Prepared: 2026-12-09 · From the code at branch `claude/lucid-wozniak-m6falz` (desktop: `app/`; mobile: `mobile/`). Facts only; what the code does today. Things not built yet (website, payments, support desk, cloud AI) are marked **not built**: each will add data flows when it is.

## 0. The short version

- Keepframe is a **desktop and mobile app with no server, no user accounts, no analytics, no crash reporting and no advertising**. The developer operates no backend and receives no user data from the app.
- All editing, including speech recognition, translation, face/body tracking, background removal and text-to-speech, runs **on the user's own device**.
- The app contacts third parties only to **download files the user asks for** (AI models, voices) or to **post to YouTube when the user signs in and asks**. In both cases the third party sees the user's IP address and standard request information. YouTube also receives the video and the account sign-in.
- One automatic connection: **Chromium's spell-checker** (inside Electron) downloads a dictionary from Google when the user types in a text field (§3, item 5).

---

## 1. Personal data: what exists and who has it

### 1.1 Held only on the user's device (never sent to the developer)

| Data | How it arrives | Notes |
| --- | --- | --- |
| Videos, photos, audio the user imports | File picker or drag-and-drop | Referenced in place on desktop; **copied** into app storage on mobile. May contain people's faces, voices, locations (EXIF/QuickTime metadata is read for rotation, colour and length only) |
| Microphone recordings (voice-over) | Desktop: Record panel; macOS asks permission (`NSMicrophoneUsageDescription`). Mobile: microphone not requested | Saved as `.m4a` in the project |
| Transcripts and captions (what people say), including a per-clip **speech index** for search | Generated on device by Whisper or pocketsphinx | Stored in the project file |
| **Face and body landmarks** (face mesh points, body pose points) and **segmentation masks** | Generated on device by MediaPipe when the user uses retouch, body shape, tracking or background removal | Stored as files in the project cache. Biometric-adjacent data about people in the footage |
| Synthetic voice audio | Generated on device (system voices or Piper voices) | Stored in the project cache |
| Text the user types (titles, captions, keywords, project names) | Keyboard | Project file |
| Preferences (language, keyboard layout, hardware encoding) | Settings | `settings.json` |
| **YouTube sign-in token** (OAuth refresh token for the `youtube.upload` permission) | Created when the user clicks "Connect YouTube channel" | Encrypted (§2) |
| YouTube post details (title, description, tags, visibility, made-for-kids answer) | Typed per upload | Held in memory and sent to YouTube; not stored |

### 1.2 Collected by the developer
**None by the app.** No telemetry, device identifiers, usage events, crash reports or IP logging: the code contains no analytics, crash-reporting or tracking SDKs and no developer-operated endpoint.

When built (**not built**), these will collect data: the website (server logs, IP), payments via a merchant of record (name, email, billing country, payment details held by the provider), licence activation if any, and support email.

### 1.3 IP addresses and device information
- The app sends **no device information of its own**. Its outgoing requests carry standard HTTP headers. The User-Agent identifies Electron/Chromium and the operating system family and version.
- Every third party in §3 therefore receives the user's **IP address** and that User-Agent on each request.
- Mobile app: **no network requests of its own** (no fetch or HTTP code in `mobile/src`). Sharing uses the system share sheet; the user picks the destination app.

---

## 2. Where data is stored, and encryption

### 2.1 Desktop locations (`userData` = macOS `~/Library/Application Support/Keepframe`, Windows `%APPDATA%\Keepframe`, Linux `~/.config/Keepframe`)

| What | Path | Retention |
| --- | --- | --- |
| Projects (timeline, transcripts, speech index, keywords) | `userData/projects/<projectId>/project.json` | Until the user deletes the project |
| **Automatic earlier versions** of each project | `userData/projects/<projectId>/versions/` | Last **30** versions, one every 2 minutes of editing |
| Working copies, waveforms, thumbnails, face/pose tracks, masks, synthetic voices, freeze frames, processed (erased/stabilised/reversed/slow-motion) copies | `userData/projects/<projectId>/cache/` | Until the project is deleted |
| Voice-over recordings | `userData/projects/<projectId>/recordings/` | Until the project is deleted |
| User-saved templates, **including copies of media** used in them | `userData/templates/` | Until the template is deleted |
| Settings | `userData/settings.json` | Until uninstall + manual removal |
| Downloaded models and voices | `userData/models/` | Until removed (voices have a Remove button; other models don't) |
| YouTube sign-in token | `userData/youtube.token` | Until Disconnect |
| Temporary audio for speech recognition and scene detection | OS temp folder (`rw-asr-*`, `kf-scenes-*`) | Deleted when each job finishes, including on error |
| Exports, packaged projects (`.keepframe`), SRT files | Wherever the user saves them | User-controlled |

Mobile: projects as JSON in the app's private `Documents/projects`; imported media **copied** into `Documents/media`; exports saved to the photo library (with permission) or shared via the share sheet.

### 2.2 Encryption
- **At rest:**
  - The YouTube token is encrypted with the OS secure store through Electron `safeStorage`: Keychain-protected key on macOS, DPAPI on Windows, libsecret/KWallet on Linux. If none is available, the app **refuses to store it** and the user must sign in again.
  - **Everything else is stored unencrypted**, protected by the OS account and any full-disk encryption the user has (FileVault, BitLocker); the app does not enable or check disk encryption.
  - Mobile files sit in the app sandbox, with iOS Data Protection or Android app-private storage per platform defaults.
- **In transit:**
  - All internet traffic is HTTPS (TLS): model and voice downloads, Google sign-in, YouTube upload.
  - Downloads are checked against pinned SHA-256 fingerprints, **except** the optional Whisper models (tiny/base/small), which are not yet pinned.
  - Google's sign-in returns to the app over `http://127.0.0.1` on a one-time local port (loopback only, never leaves the machine), protected by PKCE and a random state value as Google requires for desktop apps.
- **Process security:** the app window runs sandboxed with context isolation and no Node access, under a strict Content-Security-Policy. Local files are served to the window only from an allowlist.

---

## 3. Third parties that receive user data

No hosting, analytics, AI-API or payment processor receives data from the app today. The complete list of outbound connections in the shipped code:

| # | Recipient | When | What they receive | Role |
| --- | --- | --- | --- | --- |
| 1 | **Google LLC: OAuth** (`accounts.google.com`, `oauth2.googleapis.com`) | User clicks Connect YouTube channel; later token refreshes | Google sign-in (on Google's page, in the user's browser); the app sends the authorisation code, PKCE verifier and refresh token; IP, User-Agent | Independent controller (Google's own terms and privacy policy) |
| 2 | **Google LLC: YouTube Data API** (`www.googleapis.com/upload/youtube/v3`) | User clicks Upload to YouTube | The video file; title, description, tags, visibility, made-for-kids answer, AI-content flag; access token; IP | Independent controller (YouTube Terms of Service) |
| 3 | **Hugging Face, Inc.** (`huggingface.co` and its CDN) | User downloads a Whisper model, translation model or voice | IP, User-Agent, which file is requested. No user content | Download host |
| 4 | **GitHub, Inc.** (`github.com` releases and CDN) | User's first natural-voice download (Piper program); also installer downloads from the release page | IP, User-Agent, which file. No user content | Download host |
| 5 | **Google LLC: Chromium spell-check dictionaries** (`redirector.gvt1.com`) | Automatically, when the user types in a text field (Electron's default spell-checker is on) | IP, User-Agent, dictionary language. **No typed text** | Download host. **Not disclosed in the app today**; see §4 |
| 6 | YouTube, TikTok, Instagram, Facebook, X, LinkedIn upload pages | User clicks Open in the share panel | Nothing from the app: the page opens in the user's browser, and the user uploads there under that site's terms | Not a processor |

Not present: analytics, advertising SDKs, crash reporters, cloud AI APIs (Anthropic or others), payment gateways, email services, hosting of user content. Planned and **not built**: cloud AI features (would send transcript text to an AI provider, with opt-in), a music library (Jamendo/Freesound search), payment via a merchant of record.

---

## 4. Export and deletion: what exists, what's missing

### 4.1 Export / portability (exists)
- **Package project** (`.keepframe` file): the project with all its media, to move or back up.
- Video, audio and GIF **export** to any location; **captions as SRT**.
- Projects are plain JSON files in a documented folder.

### 4.2 Deletion (exists)
- **Delete project** (desktop): removes the whole project folder, including cache (face/pose tracks, masks, transcripts, recordings) and the 30 earlier versions.
- **Delete template**: removes its file and its media copies.
- **Remove natural voice**: removes the downloaded voice.
- **Disconnect YouTube**: deletes the local token **and revokes it at Google**.
- Temporary processing files are deleted automatically.

### 4.3 Missing (recommended before launch)

| Gap | Effect | Suggested fix |
| --- | --- | --- |
| **Mobile: deleting a project leaves its imported media** in `Documents/media` | Copies of the user's photos and videos stay on the device after "delete" | Delete the project's media copies with it (or clean up unreferenced files) |
| No **"Remove all Keepframe data"** control | Settings, models, templates and projects stay in `userData` after uninstall (desktop uninstallers don't remove it) | Settings button that deletes `userData` contents; document manual removal |
| No **"Clear analysis data"** per project | Face/pose tracks, masks and the speech index can only be removed by deleting the project | Per-project button |
| No remove button for **Whisper and translation models** | Not personal data, but disk use | Remove buttons, as for voices |
| **Spell-check dictionary download** happens without notice | IP sent to Google without disclosure | Turn spell-checking off (`spellcheck: false`) or point it at self-hosted dictionaries; or disclose it in the policy |
| Uploaded YouTube videos | Can't be deleted from Keepframe | Policy should say they're managed on YouTube (Studio) |
| **No developer-held data** | A data-subject request for app data concerns only the user's own device | Policy should state this; website, payments and support (when built) will need their own access/deletion process |

---

## 5. Points for the policy and terms

- **Children:** no accounts or collection by the developer; YouTube's made-for-kids declaration is required before upload.
- **Third parties in the user's media:** the user processes other people's faces and voices on their own device. Terms should require consent and prohibit deceptive or unlawful use. Exports with AI voices or AI edits carry an "AI-generated or AI-altered content" note in their metadata, and YouTube uploads set its synthetic-content flag.
- **Google/YouTube:** the policy must describe the YouTube data use, link Google's Privacy Policy (policies.google.com/privacy) and explain revocation (Disconnect in Keepframe, or Google Account → Security → Third-party access). The terms must bind users to the YouTube Terms of Service (youtube.com/t/terms). Google's OAuth verification requires these on a public website.
- **Licences of downloaded models and voices:** see `THIRD_PARTY_NOTICES.md`.
- **Mobile store disclosures:** both stores can be told the app **does not collect data**. That stays true unless a website login, payments or analytics are added to the app.
