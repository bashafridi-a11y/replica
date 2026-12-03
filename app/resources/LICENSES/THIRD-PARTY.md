# Third-party software in Keepframe

A summary. The complete list, with every package's version, copyright holders and full licence text, is in THIRD_PARTY_NOTICES.md (Settings → Licences and credits → Open full notices).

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
| Inter, Montserrat, Bebas Neue, Playfair Display, JetBrains Mono, Noto Sans (Arabic, Hebrew, Devanagari, Thai, JP, SC, KR) | SIL OFL 1.1 | bundled fonts |
| Permanent Marker (Font Diner, Inc.) | Apache-2.0 | bundled font |

FFmpeg is LGPL: you may replace `bin/ffmpeg` with your own build. Keepframe calls it as a separate program and does not link to it.
| onnxruntime-node | MIT | runs the AI eraser and caption translation on the computer's processor |
| @huggingface/tokenizers | Apache-2.0 | splits text into words for caption translation |
| OPUS-MT translation models (Helsinki-NLP, ONNX conversions by Xenova), downloaded on first use | CC BY 4.0 | caption translation. Credit: Jörg Tiedemann and Santhosh Thottingal, "OPUS-MT — Building open translation services for the World" (EAMT 2020), Language Technology Research Group, University of Helsinki |

## Natural voices (downloaded on first use, not part of the installer)

| component | licence | how it's used |
| --- | --- | --- |
| Piper text to speech | MIT | separate program, downloaded with the first natural voice. Source: https://github.com/rhasspy/piper |
| espeak-ng (inside the Piper download) | GPL-3.0-or-later | pronunciation, run inside the separate Piper program. Source: https://github.com/rhasspy/espeak-ng (the macOS build is made from source by `.github/workflows/piper.yml`) |
| onnxruntime (inside the Piper download) | MIT | runs the voice models |

Voice models (Piper voices, MIT), each trained on a dataset with its own licence:

| voice | dataset and licence | credit |
| --- | --- | --- |
| Alba (British English) | University of Edinburgh, https://datashare.ed.ac.uk/handle/10283/3270, CC BY 4.0 | Voice data: Alba, University of Edinburgh Centre for Speech Technology Research |
| Siwis (French) | SIWIS database, https://datashare.is.ed.ac.uk/handle/10283/2353, CC BY 4.0 | Voice data: SIWIS French speech synthesis database, University of Edinburgh |
| MLS (Dutch) | Multilingual LibriSpeech, http://openslr.org/94/, CC BY 4.0 | Voice data: Multilingual LibriSpeech (Pratap et al., 2020) |
| Davefx (Spanish), Faber (Brazilian Portuguese), Fettah (Turkish) | NabuCasa voice-datasets, CC0 | – |
| Ald (Mexican Spanish) | rmcpantoja/Ald_Mexican_Spanish_speech_dataset, Unlicense | – |
| Thorsten (German) | Thorsten-Voice by Thorsten Müller, CC0 | – |
