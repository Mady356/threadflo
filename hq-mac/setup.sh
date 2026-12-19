#!/bin/bash
set -euo pipefail
umask 077
src="$(cd "$(dirname "$0")" && pwd)"
cd "$HOME"
root="$HOME/Library/Application Support/Threadflo HQ"
[[ "$(uname -s)" == Darwin && "$(id -u)" != 0 && -f "$root/config.json" ]] || { echo "Use your Mac account with HQ V2 already installed."; exit 1; }
[[ ! -e "$root/pending.json" && ! -e "$root/verification-pending.json" && ! -e "$root/loop-active.json" && ! -e "$root/objective-pending.json" ]] || { echo "Finish current work and pause pickup first."; exit 1; }
node "$src/sign-in.mjs"
exec bash "$src/install.sh"
