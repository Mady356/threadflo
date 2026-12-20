#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
bash build-engine.sh
node replay-sales.mjs
