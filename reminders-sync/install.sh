#!/bin/bash
# Builds CW Follow-ups Sync and (re)starts it every 5 minutes. Run from anywhere: bash "<this folder>/install.sh"
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dir="$HOME/Library/Application Support/CW Follow-ups Sync"; bin="$dir/cw-followups-sync"
plist="$HOME/Library/LaunchAgents/com.ceylonwedding.followups-sync.plist"
mkdir -p "$dir" "$HOME/Library/LaunchAgents"
swiftc -O "$here/sync.swift" -o "$bin" -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$here/Info.plist"
"$bin" --self-test
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.ceylonwedding.followups-sync</string>
  <key>ProgramArguments</key><array><string>$bin</string></array>
  <key>StartInterval</key><integer>300</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$dir/sync.log</string>
  <key>StandardErrorPath</key><string>$dir/sync.log</string>
</dict></plist>
PLIST
launchctl bootout "gui/$(id -u)/com.ceylonwedding.followups-sync" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "installed: runs now and every 5 minutes; log at $dir/sync.log"
