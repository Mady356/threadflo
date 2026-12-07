#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 4 ]]; then
  echo "Usage: bash replay.sh <git-checkout> <private-synthetic-104-ledger-archive> <node_modules> <new-output-dir>" >&2
  exit 2
fi

repository="$(cd "$1" && pwd)"
archive="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
node_modules="$(cd "$3" && pwd)"
handoff="$(cd "$(dirname "$0")" && pwd)"
umask 077
mkdir "$4"
output="$(cd "$4" && pwd)"
scratch="$(mktemp -d)"
container="threadflo-scanner-123-$(openssl rand -hex 5)"
cleanup() {
  docker stop -t 3 "$container" >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap cleanup EXIT

base=621489132bd0aa7e1841e19a71ccb6779d9ecf2c
scanner=dc2ca1f8d654786cfd9d1e6866a04c8adc68b6dd
archive_checksum=ecd2e59ae2a24bb3a3627e7f53064055eb089d20f7df2e4f11ba81618c3301f0
image=public.ecr.aws/supabase/postgres:17.6.1.095
asserted_image_id=sha256:965e2dfb5a23a0d6541b6106541e777b303656ebabd4e878746b189d550c0a66
migration=supabase/migrations/20261206040000_scanner_label_lookup.sql
manifest=docs/release/pilot-rc-5f509e81/pending-migrations.json
database=threadflo_final_upgrade

test "$(git -C "$repository" merge-base "$base" "$scanner")" = "$base"
test "$(git -C "$repository" diff --name-only "$base" "$scanner" -- supabase/migrations)" = "$migration"
test "$(openssl dgst -sha256 "$archive" | awk '{print $NF}')" = "$archive_checksum"
docker image inspect "$image" --format '{{.Id}} {{.Architecture}}' > "$output/image.txt"
read -r image_id architecture < "$output/image.txt"
if [[ "$architecture" == arm64 && "$image_id" != "$asserted_image_id" ]]; then
  echo "Cached arm64 image ID differs from the recorded rehearsal image" >&2
  exit 1
fi

git -C "$repository" archive "$scanner" supabase/migrations "$manifest" \
  scripts/release/final-operational-rehearsal.mts scripts/integration-migration-witness.ts scripts/security-pg17-harness.ts |
  tar -xf - -C "$scratch"
ln -s "$node_modules" "$scratch/node_modules"

python3 - "$scratch" "$manifest" "$migration" "$base" "$scanner" "$output" <<'PY'
from hashlib import sha256
import json
from pathlib import Path
import sys

work, manifest, scanner_sql, base, scanner, output = sys.argv[1:]
root = Path(work)
path = root / manifest
data = path.read_bytes()
base_digest = "eb255fdf9f6b1b1ca60deac4bdd3b0836600c9ff907844d3cfc0d2db44a7b2e5"
scanner_digest = "fae73aea6c8b79f4b92e3afd5f0ce3f985e4f6314a273a5493a088f652d1dee0"
assert sha256(data).hexdigest() == base_digest, "RC manifest bytes differ"
release = json.loads(data)
assert release["candidateChainFiles"] == 209
assert release["production"]["ledgerRows"] == 104
assert len(release["pending"]) == 18
for entry in release["pending"]:
    assert sha256((root / entry["file"]).read_bytes()).hexdigest() == entry["sha256"]
assert sha256((root / scanner_sql).read_bytes()).hexdigest() == scanner_digest
assert len(list((root / "supabase/migrations").glob("[0-9]*.sql"))) == 210
entry = {
    "sequence": 19,
    "version": "20261206040000",
    "file": scanner_sql,
    "sha256": scanner_digest,
    "disposition": "proposed_scanner_integration",
    "originalTransactionWrapper": False,
    "workflow": "Read existing scanner labels and related jobs",
    "dependencies": "company_entities, inventory_locations, inventory_units, products, optional item_masters, production_jobs, job_issue_slips",
    "risk": "Three additive service-only invoker routines. No row writes, backfill, or new label identities.",
    "hostedComparison": [],
}
release["pending"].append(entry)
release["candidate"] = scanner
release["candidateChainFiles"] = 210
release["status"] = "synthetic_scanner_rehearsal_only"
release["proposedAtomicForwardVersions"].append(entry["version"])
release["expectedLedgerRows"] = {"before": 104, "after": 123, "fresh": 210}
release["scannerReplayBase"] = {"commit": base, "manifestSha256": base_digest}
path.write_text(json.dumps(release, indent=2) + "\n")
(Path(output) / "scanner-manifest.json").write_bytes(path.read_bytes())
PY

password="$(openssl rand -hex 24)"
docker run --rm --pull never -d --name "$container" --shm-size 64m --memory 512m \
  -e "POSTGRES_PASSWORD=$password" -p 127.0.0.1::5432 "$image" >/dev/null
ready=false
for ((attempt=0; attempt<40; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
test "$ready" = true
binding="$(docker port "$container" 5432/tcp)"
[[ "$binding" =~ ^127\.0\.0\.1:[0-9]+$ ]]

docker exec -e "PGPASSWORD=$password" "$container" \
  psql -Xv ON_ERROR_STOP=1 -U supabase_admin -d postgres \
  -c 'create role supabase_realtime_admin nologin; create role supabase_functions_admin nologin;' >/dev/null
docker exec -e "PGPASSWORD=$password" "$container" createdb -U supabase_admin -O postgres -T template0 "$database"
docker exec -i "$container" pg_restore --list < "$archive" |
  sed '/ACL .*graphql_public.*FUNCTION graphql/d' |
  docker exec -i "$container" sh -c 'umask 077; cat >/tmp/threadflo-restore.list'
docker exec -i -e "PGPASSWORD=$password" "$container" pg_restore -U supabase_admin -d "$database" \
  --exit-on-error -L /tmp/threadflo-restore.list < "$archive"

(
  cd "$scratch"
  env -u NODE_OPTIONS THREADFLO_FINAL_DATABASE_URL="postgresql://postgres:$password@$binding/$database" \
    node --import tsx scripts/release/final-operational-rehearsal.mts upgrade "$output"
) | tee "$output/upgrade.log"

docker exec -i -e "PGPASSWORD=$password" "$container" \
  psql -Xv ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -d "$database" < "$handoff/scanner-postflight.sql" \
  2>&1 | tee "$output/scanner-postflight.log"
