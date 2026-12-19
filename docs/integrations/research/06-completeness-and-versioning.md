# 06 Source completeness and versioning semantics

Code: [`lib/research/records.ts`](../../../lib/research/records.ts), [`json.ts`](../../../lib/research/json.ts).

## Canonicalization and hashing

`payload_hash = sha256(canonicalJson(payload))`, where canonical JSON means:

- object keys sorted by UTF-16 code unit, no whitespace;
- `undefined` members omitted (missing ≠ null);
- numbers written as their **source text** when kept as `RawNumber`, otherwise as `JSON.stringify(number)`;
- strings escaped as by `JSON.stringify`, with Unicode not normalized;
- arrays kept in source order, so a reordered array is a change.

Assumptions and limits: duplicate keys in a source JSON object keep the last value (as `JSON.parse` and jsonb do). Exponent notation such as `1e3` is hashed as written; jsonb renders it as `1000`, but the stored hash is computed from the source. Non-finite numbers are rejected.

## Completeness tiers

`partial` (1) < `summary` (2) < `detail` (3) < `document` (4). The adapter states which tier each record is. For example, Shopify-like list endpoints that omit tax lines are `summary`, and `fetchRecord` returns `detail`.

## Rules applied per observation

1. **Same content** (equal hash and source state) as the latest version of the same tier → no new version. A `record_observations` row (unique per run) records the sighting, and `last_seen_at` and `last_seen_run_id` are updated. (A05)
2. **Different content** → a new immutable version with `changed_paths`. These are leaf paths, `+`/`-` for added or removed keys, against the previous version of the **same tier**, so a summary is never diffed against a detail. (A06)
3. **Return to an earlier state** (A→B→A) → a new version 3 whose hash equals version 1. History stays temporal: no version is reused or deleted. (A07)
4. **Lower completeness never replaces richer evidence.** The current version is the newest version of the highest tier seen. A newer summary is stored as its own version but does not become current over a detail. The UI marks current with ★ and shows every tier. (A12)
5. **Out-of-order observations.** If the source timestamp is older than the current version of the same tier, the observation is stored with `out_of_order = true` (or linked to an identical earlier version) and does not become current. The run gets an issue. (Engine and records code)
6. **Changes during a run.** The same record seen again in the same run with different content is recorded and flagged `source_changed_during_run`.
7. **Deletion and cancellation** come only from the provider: a tombstone (`state: "deleted"`) or a cancellation state. They are stored as a version with that `source_state`, and the record's `source_state` and `state_version_id` point to it. (A13)
8. **Absence is not deletion.** A record missing from a partial, failed or even complete scan is never marked deleted. The Explorer shows "absent from last complete scan" as a computed observation, explicitly labelled as not evidence of deletion. (A13)
9. **No invented history.** Versions exist only for states we observed. The UI says that intermediate provider changes are not implied.

## Historical interpretability

Comparison result rows keep the exact `left_version_ids` and `right_version_ids` they compared. The Explorer opens those versions, not the record's current state, and badges "record changed since" when they are no longer current. Because versions are immutable, a historical comparison stays explainable after the source changes (B09).

## Evidence sets

`datasets.last_complete_run_id` points to the most recent **completed full** run. Partial, failed, interrupted, cancelled, incremental and range runs never move it (A10, A11). Comparisons and profiles record the dataset marker they used: total records, last complete run and latest version time.

## Immutability, retention and authorized deletion

`record_versions`, `import_checkpoints` and `audit_events` reject `UPDATE` and `DELETE`, even from the database owner. The only exception is inside `research.purge` or `research.apply_retention`, which set a transaction-local flag. Purge scope is a whole tenant or one connection. Audit rows survive the purge without payload content (A25).
