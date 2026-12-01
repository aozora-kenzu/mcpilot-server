#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

# Load .env if present
if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8787}"
STATE_DIR="$ROOT_DIR/.state"
LOG_DIR="$ROOT_DIR/logs"
mkdir -p "$STATE_DIR" "$LOG_DIR"
chmod 700 "$STATE_DIR"

URL_FILE="$STATE_DIR/current_url.txt"
TUNNEL_LOG="$LOG_DIR/cloudflared.log"

cleanup() {
  kill "${SERVER_PID:-}" "${TUNNEL_PID:-}" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

# Start MCP Bridge server
node "$ROOT_DIR/src/server.mjs" &
SERVER_PID=$!

# Wait for local health endpoint
for _ in $(seq 1 40); do
  if curl -fsS "http://${HOST}:${PORT}/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

# Start Cloudflare Tunnel
# Mode 1: Named tunnel via token (fixed URL, set CLOUDFLARED_TUNNEL_TOKEN in .env)
if [ -n "${CLOUDFLARED_TUNNEL_TOKEN:-}" ]; then
  if [ -n "${PUBLIC_BASE_URL:-}" ]; then
    echo "${PUBLIC_BASE_URL%/}/mcp" > "$URL_FILE"
  fi
  cloudflared tunnel --no-autoupdate run --token "$CLOUDFLARED_TUNNEL_TOKEN" >>"$TUNNEL_LOG" 2>&1 &
  TUNNEL_PID=$!
# Mode 2: Named tunnel via ~/.cloudflared/config.yml (set CLOUDFLARED_TUNNEL_NAME in .env)
elif [ -n "${CLOUDFLARED_TUNNEL_NAME:-}" ]; then
  if [ -n "${PUBLIC_BASE_URL:-}" ]; then
    echo "${PUBLIC_BASE_URL%/}/mcp" > "$URL_FILE"
  fi
  cloudflared tunnel --no-autoupdate run "$CLOUDFLARED_TUNNEL_NAME" >>"$TUNNEL_LOG" 2>&1 &
  TUNNEL_PID=$!
# Mode 3: Quick Tunnel (zero config, auto-retries on transient errors and captures trycloudflare.com URL)
else
  rm -f "$URL_FILE"
  (
    while true; do
      : > "$TUNNEL_LOG"
      cloudflared tunnel --no-autoupdate --url "http://${HOST}:${PORT}" >>"$TUNNEL_LOG" 2>&1 &
      CF_PID=$!
      for _ in $(seq 1 40); do
        FOUND_URL="$(grep -Eo 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' "$TUNNEL_LOG" | head -n 1 || true)"
        if [ -n "$FOUND_URL" ]; then
          echo "${FOUND_URL}/mcp" > "$URL_FILE"
          echo "[daemon] Public MCP URL: ${FOUND_URL}/mcp"
          break
        fi
        if ! kill -0 "$CF_PID" 2>/dev/null; then
          break
        fi
        sleep 0.5
      done
      wait "$CF_PID" || true
      sleep 5
    done
  ) &
  TUNNEL_PID=$!
fi

wait "$SERVER_PID"
