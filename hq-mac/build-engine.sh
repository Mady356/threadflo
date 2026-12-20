#!/bin/bash
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
dest="${1:-$src/hq-engine}"
if [[ "$(uname -s)" == Darwin ]]; then
  xcrun clang -std=c11 -Wall -O2 "$src/engine.c" -framework JavaScriptCore -o "$dest"
else
  cc -std=c11 -O2 "$src/engine.c" -l:libjavascriptcoregtk-4.1.so.0 -o "$dest"
fi
[[ "$(echo 'JSON.stringify(6*7)' | "$dest")" == 42 ]]
