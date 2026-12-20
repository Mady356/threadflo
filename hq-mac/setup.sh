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
# The local model (optional, free, runs on this Mac): Ollama, reached only on 127.0.0.1.
# Nothing here installs or downloads it. To use it for simple HQ tasks:
echo "Local model (optional): brew install ollama, then: ollama pull qwen2.5-coder:32b"
echo "  and start it: brew services start ollama   (or run: ollama serve)"
echo "  then in the HQ menu: HQ job agents > Local model, Verify Local on Mac, Open model for simple tasks > Local (Ollama)."
# An open model in the cloud instead (optional, a free tier): nothing runs on this Mac but the Codex CLI.
# Nothing here contacts it. The key is typed into the HQ menu and kept in the keychain only.
echo "Cloud model (optional): create a free key at https://openrouter.ai/settings/keys"
echo "  then in the HQ menu: HQ job agents > Cloud model key…, Verify Cloud on Mac, Open model for simple tasks > Cloud (OpenRouter)."
echo "  If you no longer use the local model: ollama rm qwen2.5-coder:32b   and   brew services stop ollama"
exec bash "$src/install.sh"
