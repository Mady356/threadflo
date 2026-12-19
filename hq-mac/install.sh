#!/bin/bash
set -euo pipefail
umask 077
fail(){ printf '%s\n' "$*" >&2; exit 1; }
[[ "$(uname -s)" == Darwin ]] || fail "Install on your Mac."
[[ "$(id -u)" != 0 ]] || fail "Run as your normal Mac account, without sudo."
[[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 14 ]] || fail "Requires macOS 14 or newer."
src="$(cd "$(dirname "$0")" && pwd)"
command -v node >/dev/null || fail "Install Node.js 22.13 or newer first."
node -e 'if(parseInt(process.versions.node)<22||!require("node:module").stripTypeScriptTypes)process.exit(1)' || fail "Update Node.js to 22.13+ or newer."
xcrun --find swiftc >/dev/null || fail "Install Apple's Command Line Tools first with xcode-select --install"
# Reuse an intact installation only if both the path and branch still match.
prior="$HOME/Library/Application Support/Threadflo HQ/config.json"
if [[ -f "$prior" ]]; then
  prior_repo="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).repo' "$prior")"
  prior_branch="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).branch' "$prior")"
  if [[ -d "$prior_repo" ]]; then
    cd "$prior_repo"
    [[ "$(git symbolic-ref --short HEAD)" == "$prior_branch" ]] || fail "Your installed branch changed. Switch back before upgrading."
  fi
fi
if ! git rev-parse --show-toplevel >/dev/null 2>&1; then
  folder="$(osascript -e 'POSIX path of (choose folder with prompt "Choose your Mady356/threadflo Git checkout")')"
  cd "$folder"
fi
repo="$(git rev-parse --show-toplevel)" || fail "Choose the local Threadflo checkout."
branch="$(git symbolic-ref --short HEAD)" || fail "Choose the intended local branch first."
origin="$(git remote get-url origin)"
[[ "$origin" =~ ^(https://github\.com/|git@github\.com:)Mady356/threadflo(\.git)?$ ]] || fail "Expected Mady356/threadflo as origin."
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
xcrun swiftc -parse-as-library -swift-version 5 -target "$(uname -m)-apple-macosx14.0" -framework Cocoa -framework WebKit "$src/main.swift" -o "$contents/MacOS/HQ"
for part in service site ledger digest worker agents checks diagnostics handoff profile contract cycle evaluate plan batch sales objective review recovery continuation gallery tally sync planner performance usage operations release discovery generated loop-intent loops promote; do
 node --check "$src/$part.mjs"
 cp "$src/$part.mjs" "$contents/Resources/"
done
cp "$src/drill.txt" "$src/sales.fixture.txt" "$src/receipt.fixture.txt" "$contents/Resources/"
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
<key>CFBundleVersion</key><string>15</string>
<key>CFBundleShortVersionString</key><string>9.0.0</string>
<key>LSUIElement</key><true/>
<key>LSMinimumSystemVersion</key><string>14.0</string>
</dict></plist>
PLIST
plutil -lint "$contents/Info.plist"
codesign --force --sign - "$stage/$bundle"
codesign --verify "$stage/$bundle"
node - "$repo" "$branch" "$stage" "$root/$bundle/Contents/MacOS/HQ" "$label" <<'JS'
const fs=require('node:fs');
const [repo,branch,stage,exec,label]=process.argv.slice(2);
const path=[...new Set([require('node:path').dirname(process.execPath),...process.env.PATH.split(':')].filter(p=>p.startsWith('/')&&p!==repo&&!p.startsWith(repo+'/')))].join(':');
fs.writeFileSync(stage+'/config.json',JSON.stringify({node:process.execPath,repo,branch,path}));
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
echo "Installed HQ 9.0.0. Pause new sessions, enable private sync and turn on Continuous discovery in the HQ menu."
