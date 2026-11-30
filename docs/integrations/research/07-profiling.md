# 07 Field profiling methodology

Code: [`lib/research/profile.ts`](../../../lib/research/profile.ts). Profiles are computed on demand from the **current version** of every record in a dataset (or a declared sample) and stored as history in `field_profiles`.

## Paths

Dot notation, with `[]` for "every element of an array". For example: `customer.email`, `line_items[]`, `line_items[].tax_lines[].rate`.

## Denominators (A14, A15)

| Path kind | Denominator | Present | Missing |
|---|---|---|---|
| Top-level path (no `[]`) | records scanned | records where the key exists (any value, including null) | records − present (key absent, or parent absent) |
| `x[]` (the elements themselves) | total elements of all `x` arrays | element occurrences | 0 |
| Path inside an array (`x[].y`) | object elements of the nearest enclosing array (`x[]` objects) | elements where `y` exists | elements − present |

`recordsPresent` (records with at least one occurrence) is also reported for in-array paths, so record-level and element-level coverage can both be read. Populated % = (present − null) / denominator.

## Statistics per path

- **types**: `null`, `string`, `integer`, `number` (includes exact `RawNumber`), `boolean`, `object`, `array`.
- **nullCount**: explicit `null`. **emptyCount**: `""`, `[]`, `{}`. **missingCount**: as defined above. These three are always separate.
- **distinct**: exact up to 50,000 values per path. Beyond that a K-minimum-values sketch (k = 1024, ~3% standard error) is used, flagged `exact: false` and shown as `≈`.
- **uniqueness**: distinct / non-null scalar occurrences.
- **topValues**: up to 10, only while ≤ 2000 distinct values are seen; never for sensitive paths.
- **min/max**: kept as exact source text. Integers above 2^53 compare as BigInt. Leading-zero digit strings are text, not numbers, so they get lexical min/max. Hidden for sensitive paths.
- **formats**: `integer`, `integer(exact,>2^53)`, `decimal(n)`, `decimal_text(n)`, `digits`, `digits_leading_zero`, `iso_date`, `iso_datetime`, `date_dmy_or_mdy`, `email`, `phone`, `uuid`, `code`, `whitespace_padded`, `empty`, `text`.
- **arrayLength**: min, max and total for array paths.
- **identifierCandidate**: either (a) scalar, ≥ 95% populated and ≥ 0.99 uniqueness, or (b) an identifier-like name (`id`, `sku`, `guid`, `code`, `number`, `ref`, `barcode`, `alias`, `name`) with uniqueness ≥ 0.5. These are **observations, not approved matching rules**.

## Spreadsheet columns

Uploaded CSV and XLSX rows are profiled per column. Paths look like `cells[header=SKU].raw`, with records as the denominator, so "missing" means a blank cell. Without this, all columns would mix into one `cells[].raw`. Duplicate headers share a path. Headers with `.` or `]` fall back to `cells[]`.

## Sensitivity

A path is sensitive when any of these hold:

- its name, or any ancestor's name, matches the masking patterns;
- the adapter declares it;
- its column header names personal data;
- **any of its values** looks personal (email, phone, PAN, Aadhaar, GSTIN, card). This is reported as `sensitiveReason: "values"`.

Sensitive paths get no common values and no min/max.

## Snapshot

Each profile is computed in one REPEATABLE READ transaction. Counts and payloads come from the same snapshot even while an import commits pages.

## Schema change over time

Each profile is compared with the previous profile of the same dataset: added paths, removed paths, and paths whose non-null type set changed.

## Relationship candidates

For identifier-like, non-sensitive paths, the profile stores up to 2000 **truncated sha256 hashes** of values. No raw values are stored. A new profile compares its hashes with the latest profile of every other dataset in the same tenant and reports pairs sharing ≥ 3 values. The basis is labelled as sample-based. These are hints for the comparison engine.

## Coverage and scaling

- `coverage = "full"` when every current record was scanned; `"sample"` when a `sampleLimit` was given. The Explorer labels samples "SAMPLE — not exact for the dataset".
- Payloads are streamed in keyset batches of 1000 `(dataset_id, id)`. Memory is bounded to one batch plus per-path accumulators. Exact-distinct sets are the largest component and are capped at 50k strings per path. The benchmark reports measured time and RSS.
- Sensitive detection uses [the same rules as masking](05-security.md#sensitive-data), plus the adapter's `sensitivePaths`.
