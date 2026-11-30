# Keepframe for iPhone and Android

React Native (Expo SDK 58). Shares the editing core with the desktop app: `@core/*` resolves to `../app/shared`, so splitting, trimming, speed, undo and the project file format are the same tested code.

## What's in v1

- Import videos and photos from the library, and music from Files
- A touch timeline with the playhead in the centre: scroll to scrub, tap to select, drag the white handles to trim
- Split, delete, duplicate, speed (0.25×–5×, pitch kept), volume and fades
- Text titles: colour, size, bold, box, shadow, position
- Canvas shape (9:16, 16:9, 1:1, 4:5) and background
- Undo and redo; autosave after every change
- Export to MP4 at 720p, 1080p or 4K, with no watermark, then save to Photos or share

Effects, keyframes, transitions, captions and colour grading stay on the desktop app for now. A desktop project that uses them opens on the phone with a note saying so.

## How export works

`src/plan.ts` turns a project into a flat render plan (unit-tested). Text is drawn by the same component the preview uses, captured as full-frame PNGs (`react-native-view-shot`), then the plan and the PNGs go to a local native module:

- iOS: `modules/keepframe-export/ios/KeepframeExportModule.swift` uses AVFoundation (AVMutableComposition, layer instructions, Core Animation overlays, audio mix, AVAssetExportSession)
- Android: `modules/keepframe-export/android/.../KeepframeExportModule.kt` uses Media3 Transformer (Composition, Presentation, OverlayEffect, Sonic for speed)

**Both native exporters are uncompiled.** This environment has no Xcode and can't download the Android SDK. Expect the first EAS build to need fixes there. They don't run in Expo Go either: use a development build.

## Commands

```bash
npm install
npm run typecheck
npm test                  # unit tests (render plan)
npm run build:web && npm run e2e   # the UI, through react-native-web, at iPhone size
node scripts/icons.mjs    # app icons from app/resources/brand/mark.svg
```

Run on a phone (needs your Expo account):

```bash
npx eas build --profile development --platform ios     # or android
npx expo start --dev-client
```

Store builds: `npx eas build --profile production --platform all`, then `npx eas submit`. See `replica/deploy.md`.
