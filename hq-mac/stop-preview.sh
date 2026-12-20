#!/bin/bash
set -euo pipefail
id="${1:-}"
[[ "$id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || { echo 'Pass the loop ID from HQ.'; exit 1; }
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG
[[ "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" == unix://* ]] || exit 1
name="threadflo-hq-$id"
[[ "$(docker inspect -f '{{index .Config.Labels "threadflo.loop"}}' "$name")" == "$id" ]] || exit 1
[[ "$(docker network inspect -f '{{index .Labels "threadflo.loop"}}' "$name")" == "$id" ]] || exit 1
docker rm -f "$name"
docker network rm "$name"
