# Third-party software in Keepframe

| component | licence | how it's used |
| --- | --- | --- |
| Electron, Chromium, Node.js | MIT / BSD-style | application shell |
| FFmpeg (LGPL build, no GPL components) | LGPL-2.1-or-later | separate executable `bin/ffmpeg`, `bin/ffprobe`; source: https://ffmpeg.org, build configuration in `.github/workflows/release.yml` |
| OpenH264 (via FFmpeg) | BSD-2-Clause | software H.264 encoding |
| whisper.cpp | MIT | separate executable `bin/whisper-cli` |
| Whisper model weights | MIT (OpenAI), ggml conversion by the whisper.cpp project (MIT) | `models/whisper/ggml-base-q5_1.bin` ships with the app; other sizes download on first use from the whisper.cpp model repository |
| pocketsphinx and its en-US model | BSD-2-Clause | separate executable `bin/pocketsphinx`, `models/pocketsphinx` |
| onnxruntime-web | MIT | runs the AI eraser model |
| LaMa inpainting model (downloaded on first use, not bundled) | Apache-2.0 | AI eraser |
| MediaPipe Tasks Vision + selfie segmenter, face landmarker and pose landmarker (lite) models | Apache-2.0 | background removal, face retouch, body shape |
| React, Zustand, Immer | MIT | user interface |
| Inter, Montserrat, Bebas Neue, Playfair Display, Permanent Marker, JetBrains Mono, Noto Sans (Arabic, Hebrew, Devanagari, Thai, JP, SC, KR) | SIL OFL 1.1 | bundled fonts |

FFmpeg is LGPL: you may replace `bin/ffmpeg` with your own build. Keepframe calls it as a separate program and does not link to it.
