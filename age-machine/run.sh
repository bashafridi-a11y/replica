#!/usr/bin/env bash
# Start Age Machine. Works with Wi-Fi off.
set -euo pipefail
cd "$(dirname "$0")"

if [[ ! -x .venv/bin/python ]]; then
  echo "Run ./setup.sh first."
  exit 1
fi

export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_DATASETS_OFFLINE=1
export HF_HUB_DISABLE_TELEMETRY=1 DO_NOT_TRACK=1 DISABLE_TELEMETRY=1
export PYTHONPATH=backend
export GLOG_minloglevel=2 TF_CPP_MIN_LOG_LEVEL=2

URL="http://127.0.0.1:8765"
if [[ "${AGEMACHINE_NO_BROWSER:-0}" != "1" ]]; then
  (
    for _ in $(seq 1 60); do
      if curl -s -o /dev/null "$URL/api/status"; then break; fi
      sleep 0.5
    done
    if command -v open >/dev/null; then open "$URL"; elif command -v xdg-open >/dev/null; then xdg-open "$URL" >/dev/null 2>&1; fi
  ) &
fi

exec .venv/bin/python -m agemachine.main
