#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-8787}"
HOST="${HOST:-127.0.0.1}"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: node is not installed." >&2
  exit 1
fi

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "Error: cloudflared is not installed. Run: brew install cloudflared" >&2
  exit 1
fi

cleanup() {
  echo ""
  echo "Stopping Antigravity MCP Bridge and Cloudflare Tunnel..."
  kill "${SERVER_PID:-}" "${TUNNEL_PID:-}" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

node src/server.mjs &
SERVER_PID=$!

# Wait for local server to be ready
for _ in $(seq 1 30); do
  if curl -fsS "http://${HOST}:${PORT}/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done

echo ""
echo "Starting Cloudflare Quick Tunnel to http://${HOST}:${PORT} ..."
echo "Look for the https://*.trycloudflare.com URL below and append /mcp when registering in Gemini:"
echo "  Example: https://xxxx-xxxx.trycloudflare.com/mcp"
echo ""

cloudflared tunnel --url "http://${HOST}:${PORT}" &
TUNNEL_PID=$!

wait "$SERVER_PID" "$TUNNEL_PID"
