# Scanner operational migration rehearsal

The synthetic predecessor replay passed on December 6, 2026 Pacific. Application base `621489132bd0aa7e1841e19a71ccb6779d9ecf2c` and scanner source `dc2ca1f8d654786cfd9d1e6866a04c8adc68b6dd` are pinned. The recorded base manifest had 18 migrations. The [executed scanner manifest](scanner-manifest.json) appends `20261206040000_scanner_label_lookup.sql` as file 19 with its original SHA-256 `fae73aea6c8b79f4b92e3afd5f0ce3f985e4f6314a273a5493a088f652d1dee0`. The inherited 122-row and 209-file rehearsal counts belong to the base. The combined upgrade reached 123 ledger entries and the combined migration tree contains 210 files.

## Results

- The ordinary `postgres` role on Supabase PostgreSQL `17.6.1.095` applied all 19 files atomically from a restored 104-entry synthetic predecessor. An injected failure after file eight and another after file 19 each restored the original ledger and all 306 table witnesses. The successful retry preserved those table witnesses, the pre-existing accounting job and the historical financial transaction.
- Concurrent accounting completion kept only the accepted attempt and its history. The final Tally queue and cleanup roles retained their restricted ownership and execution boundaries, with zero memberships on the three private roles.
- The scanner restored the same inventory unit and product identities from the existing synthetic barcode. The service-role RPC returned no candidates under a different business, branch or location. All three scanner routines are stable security invokers with an empty search path. Public client roles lack execution permission.
- The scanner workstream owns the fresh-chain, connected browser and physical-device results. This evidence establishes the synthetic production-predecessor upgrade and its database postflight.

[Sanitized run evidence](replay-evidence.json) · [Release SQL and checksum manifest](scanner-manifest.json)

## Reproduce

Use a checkout containing both Git objects, Node 22 with the repository's `tsx` 4.22.4 and `pg` 8.23.0 dependencies installed, Python 3, OpenSSL and local Docker. Make the exact `public.ecr.aws/supabase/postgres:17.6.1.095` image available locally. The script uses the cached image and records its platform and ID. The recorded arm64 image ID is `sha256:965e2dfb5a23a0d6541b6106541e777b303656ebabd4e878746b189d550c0a66`.

Use the authorized private **synthetic 104-entry** predecessor archive, SHA-256 `ecd2e59ae2a24bb3a3627e7f53064055eb089d20f7df2e4f11ba81618c3301f0`. The script verifies the archive, the full base manifest and all 19 SQL hashes before starting PostgreSQL. It restores schema and synthetic fixtures in a new container on a random loopback port. The restore excludes the single local GraphQL placeholder ACL recorded in the existing rehearsal. The restore administrator loads the archive, then the ordinary migration role runs the release harness and scanner postflight.

```bash
bash replay.sh "$REPO_WITH_PINNED_OBJECTS" "$PRIVATE_SYNTHETIC_ARCHIVE" \
  "$PINNED_NODE_MODULES" "$NEW_PRIVATE_RESULTS_DIRECTORY"
```

The command creates a new private output directory and stops its disposable container on exit. Only the manifest, sanitized evidence, postflight SQL and replay instructions belong in the release handoff. The archive stays private.

The production release remains gated on the reviewed complete candidate and its existing staging and cutover approvals. This run used no hosted migration or production deployment.
