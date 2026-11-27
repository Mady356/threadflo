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

Each comparison stores the config, plus left and right **dataset markers**: provider, account, dataset key, total records, last complete run and latest version time. Each stores a summary, duration and up to 20,000 result rows. Results can be paged by category in the Explorer, and a row opens the left and right source records side by side.

## Boundaries

- Read-only. A17 hashes every record and version before and after a comparison and a profile, and the hashes are equal.
- No merge, link, canonical entity or source-of-truth assignment exists in this code path.
- Matches are **candidates**. Similar names or images are never enough to equate products. Distinct supplier-scoped designs remain separate products, per the accepted rule, until the entity-resolution policy is decided with real evidence.
- Bounds: each side ≤ 250,000 records (otherwise a clear 413), ≤ 20 field pairs, validated paths.
