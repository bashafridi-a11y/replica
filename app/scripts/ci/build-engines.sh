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
case "$(uname -m)" in x86_64|amd64) HOST=x64 ;; arm64|aarch64) HOST=arm64 ;; *) HOST=unknown ;; esac
# Cross-building is supported on macOS only (Apple's clang targets either chip with -arch). It's used when GitHub has
# no Apple Silicon runners: the Intel runner builds the arm64 engines. They can't be run here, so tests skip them.
CROSS=0
if [ "$HOST" != "$ARCH" ]; then
  [ "$OS" = mac ] || { echo "cross-building $OS-$ARCH on $HOST is not supported" >&2; exit 1; }
  CROSS=1
fi
MAC_ARCH=""; [ "$OS" = mac ] && MAC_ARCH=$([ "$ARCH" = arm64 ] && echo arm64 || echo x86_64)
CMAKE_ARCH=(); [ "$OS" = mac ] && CMAKE_ARCH=(-DCMAKE_OSX_ARCHITECTURES="$MAC_ARCH")
# macOS: build for macOS 11 and later. By default clang marks binaries "needs this runner's macOS (15.x) or newer",
# so on an older Mac the app opened but macOS refused to start the bundled ffmpeg/ffprobe, and nothing imported.
# clang, make and cmake all honour this variable. 11.0 is also the oldest macOS that Electron 33 supports.
MAC_MIN=11.0
if [ "$OS" = mac ]; then export MACOSX_DEPLOYMENT_TARGET=$MAC_MIN; CMAKE_ARCH+=(-DCMAKE_OSX_DEPLOYMENT_TARGET=$MAC_MIN); fi
echo "engines: building $OS-$ARCH on a $HOST runner$([ $CROSS = 1 ] && echo ' (cross-compiling)')"
cd "$WORK"

# --- OpenH264 (static) ---
curl -fsSL "https://github.com/cisco/openh264/archive/refs/tags/v$OPENH264_VER.tar.gz" | tar xz
if [ "$CROSS" = 1 ]; then
  make -C "openh264-$OPENH264_VER" -j"$JOBS" PREFIX="$WORK/prefix" ARCH="$MAC_ARCH" CC="clang -arch $MAC_ARCH" CXX="clang++ -arch $MAC_ARCH" install-static
else
  make -C "openh264-$OPENH264_VER" -j"$JOBS" PREFIX="$WORK/prefix" install-static
fi

# --- FFmpeg, LGPL only ---
curl -fsSL "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VER.tar.xz" | tar xJ
cd "ffmpeg-$FFMPEG_VER"
# --disable-autodetect: link only what is listed here. Otherwise configure grabs whatever the build machine has
# (the Intel Mac build picked up Homebrew's libxcb, so ffprobe wouldn't start on users' Macs). zlib is for PNG.
EXTRA=(--disable-autodetect --enable-zlib)
case "$OS" in
  mac) EXTRA+=(--enable-videotoolbox --enable-audiotoolbox --enable-bzlib) ;; # no iconv: only for legacy subtitle charsets, and it needs extra link flags
  win) EXTRA+=(--enable-mediafoundation --enable-d3d11va --target-os=mingw32 --extra-ldflags=-static) ;;
  linux) ;; # no libva: it would make ffmpeg fail to start on desktops without it; OpenH264 encodes instead
esac
if [ "$CROSS" = 1 ]; then
  EXTRA+=(--enable-cross-compile --target-os=darwin --arch="$([ "$ARCH" = arm64 ] && echo aarch64 || echo x86_64)" --cc="clang -arch $MAC_ARCH" --cxx="clang++ -arch $MAC_ARCH")
fi
PKG_CONFIG_PATH="$WORK/prefix/lib/pkgconfig" ./configure --prefix="$WORK/ff" --disable-gpl --disable-nonfree --disable-doc --disable-ffplay \
  --enable-libopenh264 --pkg-config-flags=--static --extra-cflags="-I$WORK/prefix/include" --extra-ldflags="-L$WORK/prefix/lib" "${EXTRA[@]}"
make -j"$JOBS" && make install
cp "$WORK/ff/bin/ffmpeg$EXE" "$WORK/ff/bin/ffprobe$EXE" "$OUT/"
# LGPL check from the build config (works when cross-compiling too), and from the binary when it can run here
grep -q '#define CONFIG_GPL 0' config.h || { echo "ffmpeg is not an LGPL build" >&2; exit 1; }
if [ "$CROSS" = 0 ]; then "$OUT/ffmpeg$EXE" -hide_banner -buildconf | grep -q -- '--disable-gpl' || { echo "ffmpeg is not an LGPL build" >&2; exit 1; }; fi
cd "$WORK"

# --- whisper.cpp ---
git clone --depth 1 --branch "$WHISPER_VER" https://github.com/ggerganov/whisper.cpp
# Intel Macs: no Metal. ggml's Metal kernels need Apple-silicon GPU features; on Intel/AMD GPUs most are skipped and
# CI saw Whisper loop for 170 s on a 3 s clip and return garbage. The CPU path (AVX2) is reliable there.
WHISPER_GPU=()
if [ "$OS" = mac ] && [ "$ARCH" = x64 ]; then WHISPER_GPU=(-DGGML_METAL=OFF); fi
# no -march=native when the binary is for another chip
[ "$CROSS" = 1 ] && WHISPER_GPU+=(-DGGML_NATIVE=OFF)
# no OpenMP (it adds a runtime library users may not have; ggml has its own thread pool)
WHISPER_GPU+=(-DGGML_OPENMP=OFF)
# Windows: link the C/C++ runtime statically so the .exe needs no MinGW DLLs
STATIC=(); [ "$OS" = win ] && STATIC=(-DCMAKE_EXE_LINKER_FLAGS=-static)
cmake -S whisper.cpp -B whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF ${CMAKE_ARCH[@]+"${CMAKE_ARCH[@]}"} ${WHISPER_GPU[@]+"${WHISPER_GPU[@]}"} ${STATIC[@]+"${STATIC[@]}"}
cmake --build whisper.cpp/build --config Release -j"$JOBS" --target whisper-cli
find whisper.cpp/build -name "whisper-cli$EXE" -type f -exec cp {} "$OUT/" \;

# --- pocketsphinx + en-US model ---
git clone --depth 1 --branch "$SPHINX_VER" https://github.com/cmusphinx/pocketsphinx
cmake -S pocketsphinx -B pocketsphinx/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF ${CMAKE_ARCH[@]+"${CMAKE_ARCH[@]}"} ${STATIC[@]+"${STATIC[@]}"}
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

# every engine must be for the target chip: a wrong-chip binary would install fine and then fail to start
if [ "$OS" = mac ]; then
  for f in ffmpeg ffprobe whisper-cli pocketsphinx; do
    got=$(lipo -archs "$OUT/$f")
    [ "$got" = "$MAC_ARCH" ] || { echo "$f is built for '$got', expected $MAC_ARCH" >&2; exit 1; }
    minos=$(otool -l "$OUT/$f" | awk '/LC_BUILD_VERSION/{b=1} b&&$1=="minos"{print $2; exit}')
    [ -z "$minos" ] && minos=$(otool -l "$OUT/$f" | awk '/LC_VERSION_MIN_MACOSX/{b=1} b&&$1=="version"{print $2; exit}')
    # must not need a newer macOS than MAC_MIN
    [ -n "$minos" ] && [ "$(printf '%s\n%s\n' "$minos" "$MAC_MIN" | sort -V | tail -1)" = "$MAC_MIN" ] \
      || { echo "$f needs macOS ${minos:-unknown}, but the app supports macOS $MAC_MIN and later" >&2; exit 1; }
  done
  echo "engines are $MAC_ARCH and run on macOS $MAC_MIN and later"
fi
# every engine may depend only on the operating system: anything else is missing on users' computers
for f in ffmpeg ffprobe whisper-cli pocketsphinx; do
  b="$OUT/$f$EXE"
  case "$OS" in
    mac) bad=$(otool -L "$b" | tail -n +2 | awk '{print $1}' | grep -vE '^(/usr/lib/|/System/Library/)' || true) ;;
    linux) bad=$(ldd "$b" | awk '{print $1}' | grep -vE '^(linux-vdso|/lib64/ld-linux|/lib/ld-linux|ld-linux|libc\.so|libm\.so|libpthread\.so|libdl\.so|librt\.so|libz\.so|libstdc\+\+\.so|libgcc_s\.so)' || true) ;;
    win) bad=$(objdump -p "$b" | awk '/DLL Name:/{print $3}' | grep -iE '^(lib|zlib|libgcc|libstdc|libwinpthread)' || true) ;;
  esac
  [ -z "$bad" ] || { echo "$f depends on libraries users won't have:" >&2; echo "$bad" >&2; exit 1; }
done
echo "engines depend only on the operating system"
ls -la "$OUT"
