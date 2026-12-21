#!/usr/bin/env bash
# Age Machine one-time setup. This is the only step that uses the internet.
# Safe to run again: it skips what is already done.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ask() { read -r -p "$1 [y/N] " a; [[ "$a" =~ ^[Yy] ]]; }

say "Age Machine setup"
os=$(uname -s); arch=$(uname -m)
case "$os" in
  Darwin) [[ "$arch" == "arm64" ]] || echo "Note: this Mac isn't Apple Silicon; image generation will be very slow." ;;
  Linux) echo "Linux detected (supported for testing; Age Machine is built for Apple Silicon Macs)." ;;
  *) echo "Age Machine supports macOS (and Linux for testing). On Windows use setup.bat."; exit 1 ;;
esac

free_gb=$(df -Pk . | awk 'NR==2 {print int($4/1024/1024)}')
echo "Free disk space here: ${free_gb} GB"
if (( free_gb < 30 )); then
  echo "Warning: the AI models added in the next phase need about 20 GB, plus room for your photos."
  echo "Free some space before then (30 GB or more is comfortable)."
fi

if ! command -v uv >/dev/null 2>&1 && [[ ! -x "$HOME/.local/bin/uv" ]]; then
  say "Age Machine uses 'uv' (from astral.sh) to install the right Python version."
  ask "Download and install uv now?" || { echo "Setup stopped. Nothing was changed."; exit 1; }
  curl -LsSf https://astral.sh/uv/install.sh | sh
fi
UV=$(command -v uv || echo "$HOME/.local/bin/uv")

if [[ ! -x .venv/bin/python ]]; then
  say "Creating a private Python 3.11 for Age Machine (in .venv)…"
  "$UV" venv -p 3.11 .venv
fi

say "Installing Age Machine's packages (exact versions)…"
"$UV" pip install --python .venv/bin/python -r requirements.txt

say "Checking the install…"
PYTHONPATH=backend .venv/bin/python -c "import agemachine.main, mediapipe, cv2, pillow_heif; print('All good.')"

if [[ ! -f frontend/dist/index.html ]]; then
  echo "The web app files are missing (frontend/dist). Download Age Machine again."
  exit 1
fi

say "Setup done. Start Age Machine with:  ./run.sh"
