# 08 Cross-platform comparison methodology

Code: [`lib/research/compare.ts`](../../../lib/research/compare.ts).

## Inputs (recorded verbatim in `comparisons.config`)

```json
{
  "left":  { "datasetId": "…", "keyPath": "name", "filter": { "path": "financial_status", "equals": "paid" } },
  "right": { "datasetId": "…", "keyPath": "reference" },
  "normalize": ["trim"],
  "fields": [{ "left": "total_price", "right": "entries[].amount", "normalize": ["decimal_2"] }]
}
```

- Both datasets must belong to **one research tenant**, and the researcher needs `read` on it. Otherwise the comparison is refused (A20).
- Key paths may use `[]`, so one record can produce several keys (for example `variants[].sku`).
- Normalizers apply to comparison keys only. Stored payloads are never changed:

| Normalizer | Effect |
|---|---|
| `trim` | remove surrounding whitespace |
| `lowercase` | lowercase |
| `collapse_whitespace` | collapse runs of whitespace |
| `strip_hash_prefix` | remove a leading `#` |
| `digits_only` | keep digits only |
| `strip_leading_zeros` | remove leading zeros |
| `decimal_2` | two-decimal text; extra non-zero digits stay visible as `~…` |

- Only records whose source state is `present` take part. Cancelled and deleted records are excluded.
- **Column selector:** `cells[header=SKU].raw` selects array elements by a field value. Use it to compare uploaded spreadsheet columns.
- **Basis:**
  - `current` (default) compares each record's current version, read in one REPEATABLE READ snapshot. Concurrently running imports are recorded in `summary.snapshot.concurrentRuns`.
  - `last_complete_run` compares the version each record had in its dataset's last **complete** scan. It is reproducible, and unchanged by imports that commit later (B09).

## Sensitive values

- Results are redacted for researchers without `sensitive`, as listed in [05](05-security.md#sensitive-data-revised-for-finding-1).
- Filters on sensitive paths or values are refused without that scope.
- `summary.sensitivity` records which keys and fields were sensitive, and whether key values looked personal.

## Classification

| Category | Definition |
|---|---|
| `one_to_one` | key appears on exactly one left record and one right record |
| `one_to_many` | one left record, several right records |
| `many_to_one` | several left records, one right record |
| `many_to_many` | several on each side |
| `left_only` / `right_only` | key appears on one side only |
| `left_missing_key` / `right_missing_key` | record has no usable key value (absent, null or empty after normalization) |

Also reported:

- duplicate-key counts per side;
- key coverage: records with a key out of records compared, per side;
- per field pair, on `one_to_one` matches only: compared, equal, different, left missing and right missing counts, with the differing values listed on each result row.

## Recorded provenance

Each result row stores the record ids **and the exact version ids** compared. Each comparison stores the config, its basis and snapshot time, plus left and right **dataset markers**: provider, account, dataset key, total records, last complete run and latest version time. Each stores a summary, duration and up to 20,000 result rows. Results can be paged by category in the Explorer, and a row opens the left and right source records side by side.

## Boundaries

- Read-only. A17 hashes every record and version before and after a comparison and a profile, and the hashes are equal.
- No merge, link, canonical entity or source-of-truth assignment exists in this code path.
- Matches are **candidates**. Similar names or images are never enough to equate products. Distinct supplier-scoped designs remain separate products, per the accepted rule, until the entity-resolution policy is decided with real evidence.
- Bounds: each side ≤ 250,000 records (otherwise a clear 413), ≤ 20 field pairs, validated paths.
