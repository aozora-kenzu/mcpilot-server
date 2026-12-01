#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
LABEL="com.antigravity-gemini-mcp"
PLIST_PATH="$HOME/Library/LaunchAgents/${LABEL}.plist"

mkdir -p "$HOME/Library/LaunchAgents" "$ROOT_DIR/logs"
chmod +x "$ROOT_DIR/scripts/daemon.sh" "$ROOT_DIR/scripts/status.sh" "$ROOT_DIR/scripts/start-with-tunnel.sh"

cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${ROOT_DIR}/scripts/daemon.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${ROOT_DIR}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${ROOT_DIR}/logs/daemon.out.log</string>
  <key>StandardErrorPath</key>
  <string>${ROOT_DIR}/logs/daemon.err.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST_PATH"

echo "Installed and started LaunchAgent: ${LABEL}"
echo "Waiting for Cloudflare Tunnel URL..."
for _ in $(seq 1 30); do
  if [ -f "$ROOT_DIR/.state/current_url.txt" ]; then
    break
  fi
  sleep 0.5
done

"$ROOT_DIR/scripts/status.sh"
