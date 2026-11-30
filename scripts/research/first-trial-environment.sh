#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/../.."
case "${1:-}" in
  fixtures)
    exec env RESEARCH_LIVE_MODE=disabled npm run research:dev
    ;;
  acceptance)
    exec env RESEARCH_LIVE_MODE=disabled npm run test:research:ci
    ;;
  check-tools)
    for tool in node npm initdb pg_ctl psql pg_dump pg_restore; do
      command -v "$tool" > /dev/null || { printf 'Required command missing: %s\n' "$tool" >&2; exit 1; }
    done
    node -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)'
    [[ "$(pg_ctl --version)" == *" 17."* ]] || { printf 'Use PostgreSQL 17.\n' >&2; exit 1; }
    printf 'Node and PostgreSQL fixture tools are available.\n'
    ;;
  *)
    printf '%s\n' 'Usage: bash scripts/research/first-trial-environment.sh {check-tools|fixtures|acceptance}' >&2
    exit 2
    ;;
esac
