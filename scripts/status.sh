#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
LABEL="com.antigravity-gemini-mcp"
HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8787}"

echo "=== antigravity-gemini-mcp Status ==="
if launchctl print "gui/$(id -u)/${LABEL}" >/dev/null 2>&1; then
  echo "LaunchAgent : LOADED (${LABEL})"
else
  echo "LaunchAgent : NOT LOADED"
fi

if curl -fsS "http://${HOST}:${PORT}/health" >/dev/null 2>&1; then
  echo "Local API   : RUNNING (http://${HOST}:${PORT}/health)"
else
  echo "Local API   : STOPPED"
fi

if [ -f "$ROOT_DIR/.state/current_url.txt" ]; then
  echo "Public MCP  : $(cat "$ROOT_DIR/.state/current_url.txt")"
else
  echo "Public MCP  : (not yet detected — check logs/cloudflared.log)"
fi

if [ -f "$ROOT_DIR/.state/auth_secret" ]; then
  echo "AUTH_SECRET : $(cat "$ROOT_DIR/.state/auth_secret")"
elif [ -f "$ROOT_DIR/.env" ] && grep -q '^AUTH_SECRET=' "$ROOT_DIR/.env"; then
  echo "AUTH_SECRET : (configured in .env)"
fi
