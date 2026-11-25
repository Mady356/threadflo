#!/bin/bash
# Run npm scripts and save each log under a Windows-portable name (":" → "_").
# Usage: scripts/integration/run-checks.sh <out-dir> <npm-script>...
set -u; out=$1; shift; mkdir -p "$out"; status=0
for t in "$@"; do
  name=$(printf '%s' "$t" | tr -c 'A-Za-z0-9._-' '_')
  npm run -s "$t" > "$out/$name.log" 2>&1; code=$?; [ $code -ne 0 ] && status=1
  echo "$t exit $code -> $out/$name.log"
done
exit $status
