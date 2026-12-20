#!/bin/bash
set -euo pipefail
# Run from the trusted Threadflo repository. Only committed files are copied.
umask 077
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG
cd "$(git rev-parse --show-toplevel)"
[[ "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" == unix://* ]] || { echo 'Select a local Docker engine.'; exit 1; }
base=$(git rev-parse HEAD)
[[ "$base" =~ ^[a-f0-9]{40}$ ]] || exit 1
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git archive --format=tar "$base" | tar -xf - -C "$tmp"
if find "$tmp" \( -name '.env*' ! -name '*.example' -o -name '*.pem' -o -name '*.key' -o -name '.npmrc' -o -type l \) -print | grep .; then echo 'Review sensitive paths or symlinks before preparing an image.';exit 1;fi
test -f "$tmp/package-lock.json"
rm -f "$tmp/.dockerignore"
cat > "$tmp/HQ.Dockerfile" <<'EOF'
FROM node:24-bookworm-slim
WORKDIR /app
RUN chown node:node /app
USER node
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit
COPY --chown=node:node . .
ENV NEXT_TELEMETRY_DISABLED=1
EOF
docker build --label "hq.base=$base" -t "threadflo-hq-base:$base" -f "$tmp/HQ.Dockerfile" "$tmp"
