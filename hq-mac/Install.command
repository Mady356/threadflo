#!/bin/bash
set -eu
installer="$(cd "$(dirname "$0")" && pwd)/install.sh"
cd "$HOME"
exec /bin/bash "$installer"
