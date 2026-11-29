#!/bin/bash
# LJÓMA — Music Visualization Studio · v1.0.0-rc2 (shell launcher)
#
# Starts the local rendering companion and the Studio, then opens the browser.
# Nothing leaves this machine: the companion listens on 127.0.0.1 only.
#
# Requires: Node.js 20.10+ on PATH (or set NODE=/path/to/node),
#           FFmpeg on PATH (or set FFMPEG=/path/to/ffmpeg). See QUICKSTART.md.

set -u
cd "$(dirname "$0")/../.." || exit 1

NODE="${NODE:-node}"
if ! command -v "$NODE" >/dev/null 2>&1; then
  echo "Node.js was not found. Install Node.js 20.10 or newer, or run NODE=/path/to/node ./start-ljoma.command"
  read -r -p "Press Enter to close…" _
  exit 1
fi

COMPANION_PORT="${LJOMA_PORT:-8765}"
STUDIO_PORT="${LJOMA_STUDIO_PORT:-4177}"

if ! command -v ffmpeg >/dev/null 2>&1 && [ -z "${FFMPEG:-}" ]; then
  echo "FFmpeg was not found. The Studio opens, but rendering needs it: brew install ffmpeg"
  echo "(see docs/FFMPEG.md — the Studio also accepts FFMPEG=/path/to/ffmpeg)"
fi

echo "LJÓMA v1.0.0-rc2"
"$NODE" release/serve-studio.mjs --port "$STUDIO_PORT" &
STUDIO_PID=$!
"$NODE" companion/dist/companion.mjs serve --port "$COMPANION_PORT" &
COMPANION_PID=$!

cleanup() {
  kill "$STUDIO_PID" "$COMPANION_PID" 2>/dev/null
}
trap cleanup EXIT INT TERM

sleep 1
URL="http://127.0.0.1:${STUDIO_PORT}/PKPilot0021/?companion=http://127.0.0.1:${COMPANION_PORT}"
echo "Studio: $URL"
open "$URL" 2>/dev/null || echo "Open this address in your browser: $URL"
echo "Close this window (or press Ctrl+C) to stop LJÓMA."
wait
