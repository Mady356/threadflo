# 08 — Merchant integration experience (workflow and screen inventory)

No screens are designed or changed here. This is the inventory for a later design review under the approved V3 principles (minimal, one primary action per screen, existing `More` surfaces).

## 1. What exists

| Surface | Code | What it does | Reuse |
|---|---|---|---|
| More → Connections | `components/threadflo/MoreConnections.tsx`, `lib/threadflo/more-connections.ts` (`MoreConnection{name, provider, status, statusLabel, company, deviceName, syncLabel, manageHref}`; presentation `empty|inline|directory` at ≥4) | Lists ERP connections; empty/retry states | **Reuse as the single entry point** for all connections |
| Connection detail | `components/threadflo/ConnectionDetail.tsx` (connection name, status, company, paired device, refresh status, invoice accounting activity) | Bridge/Tally detail | Reuse layout pattern for every provider |
| Bridge accounting (Tally, Zoho) | `app/more/settings/bridge/**`, `lib/bridge/zoho/*`, Zoho OAuth routes `app/api/integrations/zoho/*` (connect, callback, organizations, select-organization, status, disconnect) | Approved Bridge experience incl. owner Zoho review | **Keep** for accounting (decision preserved) |
| Meta Ads merchant page | `app/more/integrations/meta-ads/page.tsx` (404 while `merchantMetaAdsReleased=false`) | Connect, select ad account, 7-day spend | Replace data path with Connect; keep page shell if approved |
| Research Explorer | `/internal/research` | Researcher/operator tool: records, versions, comparisons, runs | **Operator only. Never merchant-facing.** |

## 2. Required merchant workflows

| # | Workflow | Notes / requirement |
|---|---|---|
| W1 | Connect a provider | Start from Connections → "Add connection" → provider list grouped by capability (Sales channel, Payments, Shipping, Accounting, Ads). Unsupported → "Upload a file / tell us" |
| W2 | Select account/organization | From authenticated provider listing only (existing `listAccounts`); Shopify shop domain typed once |
| W3 | Understand permissions | Plain list of what Threadflo will read, what it will never do (no writes), and the provider's own scope names in a disclosure |
| W4 | Choose history scope | Presets (last 3/6/12 months, all) with an estimate of records/time where the provider reports totals |
| W5 | Select capabilities/datasets | Default to what the pilot needs; advanced toggle for others |
| W6 | Consent and terms | Purpose, retention, sub-processors, no cross-tenant use; recorded in Connect (G3) |
| W7 | Connection status | Connected / Needs reauthorization / Paused / Disconnected, last successful sync, next scheduled sync |
| W8 | Import progress | Per dataset: backfill progress, records, pending pages (Bridge offline), errors |
| W9 | Data completeness | Per capability: covered period, gaps, "provider does not expose X" from `limitations` |
| W10 | Errors | Sanitized provider error code (fixes Meta finding) and one next action |
| W11 | Duplicate accounts | Detect same provider account connected twice (existing worker refuses shared grants) → explain and offer to keep one |
| W12 | Conflicts & reconciliation | Review queue: candidate matches, conflicting values, unmatched records; accept/reject with reason |
| W13 | Disconnect | Stops collection; keeps data per retention unless the merchant chooses deletion |
| W14 | Revoke at provider | Attempt provider revocation (`revoke` capability); show manual instructions if it fails (S-08) |
| W15 | Reauthorize | Fresh consent; resumes from checkpoints |
| W16 | Approve consequential changes | Any adoption into Threadflo stock/ledgers or provider write: proposal → owner approval (G5) |
| W17 | Delete data | Request purge per connection; audit confirmation |

## 3. Screen inventory for design review

| Screen | Workflow(s) | New / reuse | Priority |
|---|---|---|---|
| S1 Connections home (existing) | W7 | Reuse; add non-ERP rows | P1 |
| S2 Add connection — choose capability/provider | W1 | New sheet | P1 |
| S3 Permissions & consent | W3, W6 | New | P1 (G3 blocker) |
| S4 Account/organization picker | W2 | Pattern exists (Zoho select-organization) | P1 |
| S5 History & data selection | W4, W5 | New | P1 |
| S6 Connection detail (existing pattern) | W7–W10, W13–W15 | Extend `ConnectionDetail` | P1 |
| S7 Import progress (inline in S6) | W8 | New section | P1 |
| S8 Data coverage | W9 | New section | P1 |
| S9 Review queue (matches & conflicts) | W11, W12 | New | P1 (minimal), P2 (full) |
| S10 Disconnect / revoke / delete confirmations | W13, W14, W17 | New sheets | P1 |
| S11 Approval of proposed changes | W16 | Reuse Intelligence proposals / owner decisions pattern | P2 |
| S12 File upload with column mapping | W1 unsupported | Reuse research file adapter, new mapping UI | P2 |

Accounting (Tally, Zoho) stays inside the approved Bridge flows; S6 links to them rather than duplicating. A documented reason to revisit would be a merchant with Zoho and no Bridge PC wanting read-only intelligence — that can be served by the Connect Zoho research adapter without touching the push path (D-12).
