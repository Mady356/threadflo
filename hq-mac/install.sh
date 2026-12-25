#!/bin/bash
set -euo pipefail
umask 077
fail(){ printf '%s\n' "$*" >&2; exit 1; }
[[ "$(uname -s)" == Darwin ]] || fail "Install on your Mac."
[[ "$(id -u)" != 0 ]] || fail "Run as your normal Mac account, without sudo."
[[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 14 ]] || fail "Requires macOS 14 or newer."
src="$(cd "$(dirname "$0")" && pwd)"
# Usage: bash install.sh [https://your-hq-address]
# The HQ address is the only server this app talks to. Leave it empty to install
# without one: the app then shows "Not enrolled" and takes no HQ jobs.
hq="${1:-}"
command -v node >/dev/null || fail "Install Node.js 22.13 or newer first."
node -e 'if(parseInt(process.versions.node)<22||!require("node:module").stripTypeScriptTypes)process.exit(1)' || fail "Update Node.js to 22.13+ or newer."
xcrun --find swiftc >/dev/null || fail "Install Apple's Command Line Tools first with xcode-select --install"
# Claude Code and Codex are the default HQ job agents. Gemini is optional. Not run here.
if command -v gemini >/dev/null; then
  echo "Gemini CLI found at $(command -v gemini). To use it: HQ job agents in the HQ menu, then Verify Gemini on Mac."
else
  echo "Gemini CLI not found (optional). To use Gemini for HQ jobs: npm install -g @google/gemini-cli, then run this installer again."
fi
# The local model is optional too: Ollama on this Mac, through the Codex CLI. Not installed or started here.
if command -v ollama >/dev/null; then
  echo "Ollama found. To use a local model for simple HQ tasks: ollama pull <model>, then Verify Local on Mac."
else
  echo "Ollama not found (optional). For a free local model on simple tasks: brew install ollama, ollama pull qwen2.5-coder:32b, brew services start ollama."
fi
# An open model in the cloud is optional as well: OpenRouter's free tier, through the Codex CLI.
# Nothing is installed or contacted here. The key goes into the keychain from the HQ menu.
echo "Cloud model (optional, free tier): create a key at https://openrouter.ai/settings/keys, then in the HQ menu: HQ job agents > Cloud model key…, Verify Cloud on Mac, Cloud (OpenRouter)."
# The checkout this installer sits in is the one the app uses. Only an installer outside any checkout (a downloaded copy)
# falls back to the folder of the previous installation, and only if its branch still matches.
own="$(git -C "$src" rev-parse --show-toplevel 2>/dev/null || true)"
prior="$HOME/Library/Application Support/Threadflo HQ/config.json"
prior_hq=""
if [[ -f "$prior" ]]; then
  prior_hq="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).hq||""' "$prior")"
  prior_repo="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).repo' "$prior")"
  prior_branch="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).branch' "$prior")"
  if [[ -n "$own" && "$prior_repo" != "$own" ]]; then echo "Moving HQ from $prior_repo to $own."; fi
  if [[ -z "$own" && -d "$prior_repo" ]]; then
    cd "$prior_repo"
    [[ "$(git symbolic-ref --short HEAD)" == "$prior_branch" ]] || fail "Your installed branch changed. Switch back before upgrading."
  fi
fi
if [[ -n "$own" ]]; then cd "$own"; fi
if ! git rev-parse --show-toplevel >/dev/null 2>&1; then
  folder="$(osascript -e 'POSIX path of (choose folder with prompt "Choose your Mady356/threadflo Git checkout")')"
  cd "$folder"
fi
repo="$(git rev-parse --show-toplevel)" || fail "Choose the local Threadflo checkout."
branch="$(git symbolic-ref --short HEAD)" || fail "Choose the intended local branch first."
origin="$(git remote get-url origin)"
[[ "$origin" =~ ^(https://github\.com/|git@github\.com:)Mady356/threadflo(\.git)?$ ]] || fail "Expected Mady356/threadflo as origin."
if [[ -z "$hq" && -t 0 ]]; then
  read -r -p "HQ address (https://…, Enter to keep '${prior_hq:-none}'): " hq || true
fi
hq="${hq:-$prior_hq}"
hq="${hq%/}"
[[ -z "$hq" || "$hq" =~ ^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$ ]] || fail "The HQ address must look like https://hq.example with no path."
root="$HOME/Library/Application Support/Threadflo HQ"
label=in.threadflo.hq.companion
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
[[ ! -e "$root/pending.json" && ! -e "$root/verification-pending.json" && ! -e "$root/objective-pending.json" && ! -e "$root/review-pending.json" && ! -e "$root/loop-active.json" && ! -e "$root/operations-pending.json" ]] || fail "Wait for the active HQ session to finish before reinstalling."
mkdir -p "$root" "$HOME/Library/LaunchAgents"
chmod 700 "$root"
stage="$(mktemp -d "$root/build.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
bundle="Threadflo HQ.app"
contents="$stage/$bundle/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"
echo "Building Threadflo HQ..."
xcrun swiftc -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx14.0" -framework Cocoa -framework Security -framework UserNotifications "$src/main.swift" -o "$contents/MacOS/HQ"
for part in service site ledger digest worker follow deliver ship rounds context suites size judge steward steward-run steward-hooks planning gemini cursor parts local cloud exhaustion difficulty agents checks diagnostics handoff profile contract cycle evaluate plan batch sales objective review recovery continuation gallery tally sync planner performance usage operations release discovery generated loop-intent loops promote; do
 node --check "$src/$part.mjs"
 cp "$src/$part.mjs" "$contents/Resources/"
done
# main.swift is kept beside the modules only so the app can tell when it is older than the checkout.
cp "$src/main.swift" "$src/drill.txt" "$src/sales.fixture.txt" "$src/receipt.fixture.txt" "$contents/Resources/"
bash "$src/build-engine.sh" "$contents/MacOS/hq-engine"
codesign --force --sign - "$contents/MacOS/hq-engine"
node "$src/precheck.mjs" "$contents"
cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>HQ</string>
<key>CFBundleIdentifier</key><string>$label</string>
<key>CFBundleName</key><string>Threadflo HQ</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>16</string>
<key>CFBundleShortVersionString</key><string>10.0.0</string>
<key>LSUIElement</key><true/>
<key>LSMinimumSystemVersion</key><string>14.0</string>
</dict></plist>
PLIST
plutil -lint "$contents/Info.plist"
codesign --force --sign - "$stage/$bundle"
codesign --verify "$stage/$bundle"
node - "$repo" "$branch" "$stage" "$root/$bundle/Contents/MacOS/HQ" "$label" "$hq" <<'JS'
const fs=require('node:fs');
const [repo,branch,stage,exec,label,hq='']=process.argv.slice(2);
const path=[...new Set([require('node:path').dirname(process.execPath),...process.env.PATH.split(':')].filter(p=>p.startsWith('/')&&p!==repo&&!p.startsWith(repo+'/')))].join(':');
fs.writeFileSync(stage+'/config.json',JSON.stringify({node:process.execPath,repo,branch,path,hq}));
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
fs.writeFileSync(stage+'/agent.plist','<?xml version="1.0" encoding="UTF-8"?>'+
 '<plist version="1.0"><dict><key>Label</key><string>'+label+'</string>'+
 '<key>ProgramArguments</key><array><string>'+escape(exec)+'</string></array>'+
 '<key>RunAtLoad</key><true/><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>'+
 '<key>ThrottleInterval</key><integer>30</integer><key>LimitLoadToSessionType</key><string>Aqua</string></dict></plist>');
JS
plutil -lint "$stage/agent.plist"
[[ ! -e "$root/pending.json" && ! -e "$root/verification-pending.json" && ! -e "$root/objective-pending.json" && ! -e "$root/review-pending.json" && ! -e "$root/loop-active.json" && ! -e "$root/operations-pending.json" ]] || fail "A session started during the build. Pause pickup and retry later."
running=0
if launchctl print "$domain/$label" >/dev/null 2>&1; then
 launchctl bootout "$domain/$label"
 running=1
fi
if [[ -e "$root/pending.json" || -e "$root/verification-pending.json" || -e "$root/objective-pending.json" || -e "$root/review-pending.json" || -e "$root/loop-active.json" || -e "$root/operations-pending.json" ]]; then
 if [[ "$running" == 1 ]]; then launchctl bootstrap "$domain" "$plist"; fi
 fail "A session was started during setup. Let it finish first."
fi
backup="$(mktemp -d "$root/before-upgrade.XXXXXX")"
if [[ -e "$root/config.json" ]]; then cp "$root/config.json" "$backup/config.json"; fi
if [[ -e "$plist" ]]; then cp "$plist" "$backup/agent.plist"; fi
if [[ -d "$root/$bundle" ]]; then mv "$root/$bundle" "$backup/previous.app"; fi
restore_previous(){
 trap - ERR
 set +e
 launchctl bootout "$domain/$label" >/dev/null 2>&1
 if [[ -d "$root/$bundle" ]]; then mv "$root/$bundle" "$stage/failed.app"; fi
 if [[ -d "$backup/previous.app" ]]; then mv "$backup/previous.app" "$root/$bundle"; fi
 if [[ -f "$backup/config.json" ]]; then cp "$backup/config.json" "$root/config.json"; else rm -f "$root/config.json"; fi
 if [[ -f "$backup/agent.plist" ]]; then cp "$backup/agent.plist" "$plist"; else rm -f "$plist"; fi
 if [[ "$running" == 1 && -f "$plist" ]]; then launchctl bootstrap "$domain" "$plist"; fi
 fail "Upgrade failed. Attempted to restore the previous installation. Check the HQ menu."
}
trap restore_previous ERR
mv "$stage/$bundle" "$root/$bundle"
mv "$stage/config.json" "$root/config.json"
mv "$stage/agent.plist" "$plist"
launchctl bootstrap "$domain" "$plist"
launchctl print "$domain/$label" >/dev/null
trap - ERR
rm -rf "$backup"
if [[ -n "$hq" ]]; then
 echo "Installed HQ 10.0.0 for $hq. In the HQ menu: Enrol this Mac…, verify Claude Code and Codex, then Accept HQ jobs on this Mac."
else
 echo "Installed HQ 10.0.0 with no HQ address. The app shows Not enrolled. Run: bash install.sh https://your-hq-address"
fi
