#!/bin/bash
set -euo pipefail
umask 077
src="$(cd "$(dirname "$0")" && pwd)"
cd "$HOME"
root="$HOME/Library/Application Support/Threadflo HQ"
[[ "$(uname -s)" == Darwin && "$(id -u)" != 0 && -f "$root/config.json" ]] || { echo "Use your Mac account with HQ V2 already installed."; exit 1; }
[[ ! -e "$root/pending.json" && ! -e "$root/verification-pending.json" && ! -e "$root/loop-active.json" && ! -e "$root/objective-pending.json" ]] || { echo "Finish current work and pause pickup first."; exit 1; }
node "$src/sign-in.mjs"
# Gemini (optional) keeps its HQ settings in a separate folder. Its Google sign-in is
# Gemini's own: usually the macOS keychain, shared with your normal Gemini login.
if command -v gemini >/dev/null; then
  mkdir -p "$HOME/.gemini-threadflo-hq" && chmod 700 "$HOME/.gemini-threadflo-hq"
  echo "Gemini CLI found. If Verify Gemini on Mac reports a sign-in problem, run once:"
  echo "  GEMINI_CLI_HOME=\"\$HOME/.gemini-threadflo-hq\" gemini"
  echo "choose Sign in with Google, then type /quit. Do not use an API key."
fi
exec bash "$src/install.sh"
