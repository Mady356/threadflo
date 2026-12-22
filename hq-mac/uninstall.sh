#!/bin/bash
set -euo pipefail
[[ "$(uname -s)" == Darwin && "$(id -u)" != 0 ]] || exit 1
root="$HOME/Library/Application Support/Threadflo HQ"
label=in.threadflo.hq.companion
domain="gui/$(id -u)"
if [[ -e "$root/pending.json" || -e "$root/verification-pending.json" || -e "$root/objective-pending.json" || -e "$root/loop-active.json" || -e "$root/operations-pending.json" || -e "$root/review-pending.json" ]]; then
 echo "A result is still pending. Let it sync before removing the app."
 exit 1
fi
if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
rm -f "$HOME/Library/LaunchAgents/$label.plist" "$root/config.json"
rm -rf "$root/Threadflo HQ.app"
defaults delete "$label" 2>/dev/null || true
# The HQ device key. Also revoke this Mac in HQ.
security delete-generic-password -s in.threadflo.hq.companion.worker >/dev/null 2>&1 || true
echo "Removed the login agent, the app and this Mac's HQ key. Revoke this Mac in HQ. Session folders and CLI sign-ins were kept."
