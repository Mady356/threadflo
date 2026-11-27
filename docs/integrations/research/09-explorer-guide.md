# 09 Research Explorer user guide

Internal, desktop-oriented tool at **`/internal/research`**, for authorized founders and researchers only. It is not a merchant-facing module and does not change Purchase, Production, Sales or More. Every figure is read from the research database; nothing is hard-coded. Screenshots of a local synthetic session are in [`evidence/screenshots/`](evidence/screenshots/).

## Header

- **Business**: research tenants for which you hold a live grant. Your scopes are shown beside the selector. With no grants, the page explains that a grant must be issued explicitly ([screenshot](evidence/screenshots/09-no-grants.jpg)).
- **Dev identity** (local development only): switch between the synthetic researchers `user-alice`, `user-bob` and `user-nobody` to check permission boundaries.

## Connections ([screenshot](evidence/screenshots/01-connections-capabilities.jpg))

- Lists provider accounts with status, auth method, granted permissions, last validation and last successful retrieval. Missing required permissions, and permissions broader than needed (for example a write scope), are flagged.
- **Capabilities** opens the adapter manifest for that connection: datasets, identity semantics, pagination, history, incremental support, deletion semantics, consistency, rate limit, allowed hosts and limitations. Each dataset has **Collect** with a mode: full, incremental, date range, or single record where supported. Unsupported modes are not offered.
- **Health** re-validates the credentials and the account identity. A changed account is flagged as authorization required.
- **Reauthorize** (OAuth) appears when a connection needs authorization. **Disconnect** revokes at the provider where supported and destroys stored credentials.
- **Capabilities** also lists every declared endpoint rule (method, host, path template, allowed query names, body check), and **declared versus implemented** capabilities. **Discover account datasets** appears for adapters that implement discovery.
- **Connect a provider account**: providers with a connection host (for example a shop domain) ask for it first. Credential providers show password fields named by the manifest. OAuth providers start authorization; synthetic providers show a simulated consent button.
- **Collection runs**: status, retrieved, distinct versus provider-expected counts, pages, new versions, issue codes and errors. Use **Cancel** on live runs and **Resume** on interrupted, failed or authorization-required runs ([interrupted](evidence/screenshots/04-run-interrupted-rate-limit.jpg) → [resumed](evidence/screenshots/05-run-resumed-completed.jpg)). The page polls while runs are live.
- **Simulator faults** (local development only): inject 429s, truncation, expired auth or a skipped page, to exercise recovery.

## Datasets ([screenshot](evidence/screenshots/02-datasets.jpg))

For each dataset: record count, records the source marked deleted or cancelled, source time coverage (earliest to latest source timestamps), last run status with distinct/expected, last complete scan, and the number of records **absent from the last complete scan**. That last number is labelled "not evidence of deletion". Also shown: pagination, consistency and incremental limits, plus any file parse warnings.

## Records ([screenshot](evidence/screenshots/03-record-detail-masked.jpg))

- Search and page through records, filtering by source state. Search matches external ids only, unless you hold the `sensitive` scope, in which case it also matches content. The page says which applies.
- Record detail shows provider, account and dataset provenance, then the version history: version, completeness, source state, source updated time, first observed time, observation count and number of changed paths. ★ marks the current evidence. Out-of-order versions are badged.
- Selecting a version shows the previous version side by side, with changed paths highlighted. Exact large numbers display with an `exact` tag. `null` and missing keys are visually distinct.
- Sensitive values are **masked by default**. **Show unmasked (audited)** appears only with the `sensitive` scope.
- **Retrieve source document** appears for adapters with document capability.

## Profiles ([screenshot](evidence/screenshots/06-field-profile.jpg))

**Profile all records** or **Sample 500**. Coverage is labelled either "entire dataset" or "SAMPLE — not exact". The table shows each path's denominator, populated %, missing, null, empty, type mix, distinct (≈ when estimated), uniqueness, formats, range, identifier-candidate observation and common values (masked for sensitive fields). Schema changes since the previous profile, and relationship candidates found by hashed sample overlap, appear above the table.

## Compare ([result](evidence/screenshots/07-comparison-result.jpg), [side by side](evidence/screenshots/08-comparison-side-by-side.jpg))

Choose the basis: current evidence (one snapshot), or each dataset's last complete scan (reproducible). Then pick two datasets in the selected business, a key path on each side (suggestions come from the latest profile), normalizers, and optional field pairs. The result shows category counts (click one to filter), key coverage, duplicate keys and per-field equal/different counts. Clicking a row opens, side by side, the **exact versions that were compared**, flagged "still current" or "record changed since". Keys and differing values are masked unless you hold `sensitive`. Previous comparisons are listed with their configuration. The page states that matches are research candidates and nothing is merged.

## Documents

Upload CSV, XLSX, JSON or PDF (`import` scope). The page shows the ingestion result and warnings. The list shows origin, type, size, SHA-256 and extraction status. **Download original** and the **redacted report exports** (JSON, or field-profile CSV) need the `export` scope and are audited.

## Audit

Researchers with the `manage` scope see the tenant's audit trail: actor, action, target and payload-free detail.

## States covered

The page has explicit states for: loading; empty (no connections, datasets, records or profile); no grants; signed out (401); permission denied (403, with the server's reason); disconnected and authorization-required connections; partially completed, interrupted and failed runs with issue lists; and errors from the API, which are shown without internal details.
