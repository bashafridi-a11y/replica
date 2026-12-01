#!/usr/bin/env bash
# Builds the bundled command-line engines for this runner's OS/arch into resources/bin/<os>-<arch>:
#   ffmpeg + ffprobe (LGPL: no x264/x265; OpenH264 + platform hardware encoders), whisper-cli, pocketsphinx (+ model).
# Runs in GitHub Actions (macOS, Linux; Windows via MSYS2 bash). Versions are pinned.
set -euo pipefail
FFMPEG_VER=7.1
OPENH264_VER=2.5.0
WHISPER_VER=v1.7.4
SPHINX_VER=v5.0.3
OS="${KF_OS:?mac|win|linux}"; ARCH="${KF_ARCH:?x64|arm64}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/resources/bin/$OS-$ARCH"; WORK="$(mktemp -d)"; mkdir -p "$OUT" "$ROOT/resources/models/pocketsphinx"
EXE=""; [ "$OS" = win ] && EXE=".exe"
JOBS=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)
cd "$WORK"

# --- OpenH264 (static) ---
curl -fsSL "https://github.com/cisco/openh264/archive/refs/tags/v$OPENH264_VER.tar.gz" | tar xz
make -C "openh264-$OPENH264_VER" -j"$JOBS" PREFIX="$WORK/prefix" install-static

# --- FFmpeg, LGPL only ---
curl -fsSL "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VER.tar.xz" | tar xJ
cd "ffmpeg-$FFMPEG_VER"
EXTRA=()
case "$OS" in
  mac) EXTRA+=(--enable-videotoolbox --enable-audiotoolbox) ;;
  win) EXTRA+=(--enable-mediafoundation --enable-d3d11va --target-os=mingw32) ;;
  linux) EXTRA+=(--enable-vaapi) ;;
esac
PKG_CONFIG_PATH="$WORK/prefix/lib/pkgconfig" ./configure --prefix="$WORK/ff" --disable-gpl --disable-nonfree --disable-doc --disable-ffplay \
  --enable-libopenh264 --pkg-config-flags=--static --extra-cflags="-I$WORK/prefix/include" --extra-ldflags="-L$WORK/prefix/lib" "${EXTRA[@]}"
make -j"$JOBS" && make install
cp "$WORK/ff/bin/ffmpeg$EXE" "$WORK/ff/bin/ffprobe$EXE" "$OUT/"
"$OUT/ffmpeg$EXE" -hide_banner -buildconf | grep -q -- '--disable-gpl' || { echo "ffmpeg is not an LGPL build" >&2; exit 1; }
cd "$WORK"

# --- whisper.cpp ---
git clone --depth 1 --branch "$WHISPER_VER" https://github.com/ggerganov/whisper.cpp
# Intel Macs: no Metal. ggml's Metal kernels need Apple-silicon GPU features; on Intel/AMD GPUs most are skipped and
# CI saw Whisper loop for 170 s on a 3 s clip and return garbage. The CPU path (AVX2) is reliable there.
WHISPER_GPU=()
if [ "$OS" = mac ] && [ "$ARCH" = x64 ]; then WHISPER_GPU=(-DGGML_METAL=OFF); fi
cmake -S whisper.cpp -B whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF ${WHISPER_GPU[@]+"${WHISPER_GPU[@]}"}
cmake --build whisper.cpp/build --config Release -j"$JOBS" --target whisper-cli
find whisper.cpp/build -name "whisper-cli$EXE" -type f -exec cp {} "$OUT/" \;

# --- pocketsphinx + en-US model ---
git clone --depth 1 --branch "$SPHINX_VER" https://github.com/cmusphinx/pocketsphinx
cmake -S pocketsphinx -B pocketsphinx/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF
cmake --build pocketsphinx/build --config Release -j"$JOBS"
find pocketsphinx/build -name "pocketsphinx$EXE" -type f -perm -u+x -exec cp {} "$OUT/" \; || find pocketsphinx/build -name "pocketsphinx$EXE" -exec cp {} "$OUT/" \;
cp -R pocketsphinx/model/en-us/* "$ROOT/resources/models/pocketsphinx/"

# --- Whisper base model (quantised), shipped so good captions work offline with no download ---
# Checked for shape and size, and against WHISPER_MODEL_SHA256 (pinned in .github/workflows/release.yml).
MODEL_DIR="$ROOT/resources/models/whisper"; mkdir -p "$MODEL_DIR"
MODEL="$MODEL_DIR/ggml-base-q5_1.bin"
if [ ! -s "$MODEL" ]; then
  curl -fsSL --retry 3 -o "$MODEL.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin"
  mv "$MODEL.part" "$MODEL"
fi
SIZE=$(wc -c < "$MODEL" | tr -d ' ')
MAGIC=$(head -c 4 "$MODEL" | od -An -tx1 | tr -d ' \n')
SHA=$( (sha256sum "$MODEL" 2>/dev/null || shasum -a 256 "$MODEL") | cut -d' ' -f1)
echo "whisper model: $SIZE bytes, sha256 $SHA"
[ "$MAGIC" = "6c6d6767" ] || { echo "not a ggml model (magic $MAGIC)"; exit 1; }
[ "$SIZE" -gt 40000000 ] && [ "$SIZE" -lt 90000000 ] || { echo "unexpected model size $SIZE"; exit 1; }
if [ -n "${WHISPER_MODEL_SHA256:-}" ] && [ "$SHA" != "$WHISPER_MODEL_SHA256" ]; then echo "model checksum mismatch"; exit 1; fi

ls -la "$OUT"
