# Report identity, observations and history

An Insights row is an aggregate observation under a report definition. `ad_id + date` is insufficient. Source records are already isolated by tenant, provider, connection and dataset in the shared engine; the provider external ID additionally encodes the complete reporting scope.

| Identity input | Why it is necessary |
| --- | --- |
| Ad-account ID | Distinguishes otherwise similar reports across advertisers/accounts. |
| Report level and source object ID | Account/campaign/ad-set/ad totals refer to different populations. |
| Row `date_start` and `date_stop` | Distinguishes daily/period aggregates and overlapping intervals. |
| Requested collection interval | Separate calls covering different source windows can use different estimation/aggregation context; they must not silently replace one another. |
| Ordered breakdown names and row values | A total differs from age/gender/placement/product cells. Missing dimension has a distinct representation from an actual value. |
| Requested attribution window set | A request exposing `1d_click` differs from one exposing `7d_click`/`1d_view`. |
| Effective returned `attribution_setting` | A source report applying a different setting cannot replace the earlier attribution configuration; retained in identity, payload and provenance. |
| Returned currency and validated account time zone | Different financial/reporting contexts must remain distinguishable, even for otherwise identical row dates. |
| Definition hash | Covers API pin, fields, level, breakdowns, time increment and semantic reporting configuration; incompatible definitions cannot collide. |

The implemented `insightsRowId` constructs a deterministic key using native text identities and a SHA-256-based definition/scope digest. See the function and provider tests for the exact versioned encoding. Canonical JSON prevents differences in JSON property order from becoming spurious identity changes. The report definitions are fixed in code; callers cannot inject arbitrary breakdowns, filters, fields or endpoints.

## Observation versus definition

Do not include retrieval time in the record identity. Repeating **the same definition, requested interval and row interval** identifies the same source record. The engine records an observation of an unchanged payload and creates a new version when source content changes. Earlier versions remain accessible. Different attribution or requested intervals remain separate records/datasets. Never collapse them through ad/date matching during comparison.

The observation distinguishes three clocks:

1. Source interval: the date range to which delivery/actions are assigned.
2. Source object update/event time where the API provides it. Insights do not provide an exact revision timestamp, so none is invented.
3. Retrieval/observation timestamp: when Threadflo read the report.

Provenance preserves account time zone/currency, requested windows, returned applied attribution, mixed action reporting time, unavailable fields, estimated metrics/breakdowns, reporting limits, retrieval time and non-additive metric annotations. API version alone cannot describe an out-of-cycle semantic change; update the semantic configuration/hash when known source behavior changes materially.

**Shared-foundation limit:** the pinned base deduplicates identical native payloads without storing every repeated provider-provenance object. The shared `record_observations` timestamp records the later observation, but a version's provider `retrieved_at` and other provenance can still describe the first retrieval of that unchanged version. Use observation history to establish repeated reads; do not claim a fresh provider-provenance snapshot was retained for every unchanged read. Coordinate an observation-level provenance contract with Agent 1 if that distinction is required. Do not inject a retrieval timestamp as `sourceVersion` to force artificial metric revisions.

## Re-fetch strategy

The adapter declares no incremental change cursor for Insights. For research, repeat an identical recent range to inspect revisions, then compare native versions. The rolling 28-day policy is a starting heuristic drawn from Meta's documented revision guidance, not an immutable accounting close. A future worker schedule should re-fetch overlapping recent windows, retain all observations and periodically audit older periods when source corrections or a semantic migration justify it. This phase creates no automatic schedule.

Source totals and observation history have different roles. Never sum earlier and later versions; never sum the same account's overlapping windows or parallel attribution definitions. Reach/frequency and ratios need source-computed totals or a separately justified recomputation from compatible additive numerators/denominators.

## Non-row history

Campaign/ad-set/ad records preserve native relationships, timestamps and explicit status. Re-fetching configuration creates local observation history from collection onward. Account activities provide additional events where exposed; they do not reconstruct every earlier campaign state. A missing object/cell is not a deletion or actual zero. Suppression and retention can make an earlier row unavailable while its stored history must remain intact.
