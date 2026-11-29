# Meta Ads — sandbox first trial

## Accounts (owner-created 2026-11-29, all free)

| | ID |
| --- | --- |
| App `Threadflo Research (test)` (unpublished, development_access tier) | `1306563171630396` |
| Business portfolio `Threadflo Test Textiles` (unverified) | `1146500294767189` — owns the app |
| Sandbox ad account `Threadflo Test Textiles Sandbox` | `act_1549531426935220` — no associated Page |

Meta refused adding the sandbox account to the portfolio ("You don't have access to this ad account"): sandbox accounts belong to the app, not a portfolio.

## Open issue: business check

`metaAds.validate` refuses an ad account whose `business.id` differs from the connection's declared `business_id`. If the sandbox reports no business, the research connection cannot be validated. The seeder records what Meta reports as `account:business` in `.research-seed/meta-apply.json`. If it is `none`, the owner decides between:

- **(a)** a reviewed, trial-only exception that accepts an empty business for exactly `act_1549531426935220` (not implemented; needs owner approval of the exact wording); or
- **(b)** stopping Meta at seeding and waiting for a real ad account owned by the portfolio.

The gate is not changed without that decision.

## Seeding (after owner approval)

1. Customize → Tools → Get Access Token: tick **ads_management** only → Get Token. Store it without displaying it:
   `security add-generic-password -U -a threadflo-research-local -s META_SEED_ACCESS_TOKEN -w`
2. `SEED_APPROVAL_REF=<ref> SEED_APPROVED_ACCOUNT=meta:act_1549531426935220 npm run -s research:seed -- apply meta act_1549531426935220`
   It verifies the account ID, name prefix and zero `amount_spent`, then creates 2 campaigns and 2 ad sets, all **PAUSED**, with no ads or creatives (an ad needs a Page). Reruns adopt objects by exact name.
3. Delete `META_SEED_ACCESS_TOKEN` from Keychain afterwards.

## Research credential (after seeding)

Get Access Token again with **ads_read** only. Get Token revokes the earlier grant, so the seeding token stops working. The adapter refuses any token carrying `ads_management` or `business_management`.

## Proposed first trial (draft, not approved)

- Provider `meta.ads`, adapter 0.1.0, account `act_1549531426935220`, origin `https://graph.facebook.com`.
- Datasets: `ad_account` and `campaigns` (full); `insights_account_daily` for the seeding day (inclusive).
- Expected: 1 account (currency and time zone as recorded by the seeder), 2 PAUSED campaigns, **0** Insights rows, spend 0.
- 30-minute enrollment, 24-hour expiry; egress only to `graph.facebook.com`.
