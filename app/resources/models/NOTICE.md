# Bundled models

| file | source | license |
| --- | --- | --- |
| `selfie_segmenter.tflite` | Google MediaPipe, `storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/` | Apache-2.0 |
| `face_landmarker.task` | Google MediaPipe, `storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/` (sha256 `64184e22…0bc9ff`) | Apache-2.0 |
| `pose_landmarker_lite.task` | Google MediaPipe, `storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/` (sha256 `59929e1d…690d574a`) | Apache-2.0 |

Downloaded on first use (not bundled): whisper.cpp ggml models from `huggingface.co/ggerganov/whisper.cpp` (MIT, weights from OpenAI Whisper, MIT).
The optional basic engine uses pocketsphinx's bundled en-US model (BSD-2-Clause), shipped with the pocketsphinx binary in `resources/bin` at packaging time.
