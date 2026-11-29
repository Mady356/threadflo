# Meta Ads — sandbox first trial

## Accounts (owner-created 2026-11-29, all free)

| | ID |
| --- | --- |
| App `Threadflo Research (test)` (unpublished, development_access tier) | `1306563171630396` |
| Business portfolio `Threadflo Test Textiles` (unverified) | `1146500294767189` — owns the app |
| Sandbox ad account `Threadflo Test Textiles Sandbox` | `act_1549531426935220` — no associated Page |

Meta refused adding the sandbox account to the portfolio ("You don't have access to this ad account"): sandbox accounts belong to the app, not a portfolio.

## Seeding result (2026-11-29, approval `meta-seed-2026-11-29`)

The owner accepted the sandbox ToS and issued the seeding token from the sandbox row's "Get access token" action. That token also carries page permissions; it was used only for the calls below.

- Sandbox: INR, Asia/Kolkata, account_status 1, amount_spent 0 before and after.
- Campaigns (PAUSED): `120330000260610401` TTT Diwali Sarees (TEST), OUTCOME_SALES; `120330000260613501` TTT Kurta Retargeting (TEST), OUTCOME_TRAFFIC.
- Ad sets (PAUSED, REACH, ₹200/day, no destination): `120330000260611101`, `120330000260613901`. Ads: 0.
- LINK_CLICKS and WEBSITE destination were rejected for Sales without a pixel; goals were probed with `execution_options=["validate_only"]`.

## Open issue: business check (blocks the research connection)

Meta returns `(#100) Requires business_management permission to access the field` for the account's `business` field. `metaAds.validate` requests `business` in `ACCOUNT_FIELDS` and then requires `business.id` to equal the declared `business_id`, while forbidding `business_management`. An `ads_read`-only token therefore cannot pass validation on this sandbox, and Meta would not add the sandbox to the portfolio. The owner decides between:

- **(a)** the sandbox business waiver below (owner chose to draft it on 2026-11-29); or
- **(b)** stopping Meta at seeding and waiting for a real ad account owned by the portfolio.

## Exception META-SBX-2026-11-001 (approved by the owner in chat, 2026-11-29, "Approve as written")

Code: migration `016_meta_sandbox_business_exception.sql`, `lib/research/adapters/meta-ads.ts` (`sandboxWaived`), the connect check in `lib/research/operations.ts`. Tests: P13 and D06 in `provider-trial-authority-tests.mts` (19/19); Meta adapter acceptance 27/27.

What it changes, only when an owner-only trial approval row carries `business_check_exception = 'meta-sandbox:act_1549531426935220'`:

1. The adapter does not request the `business` and `owner` account fields, and skips the business-portfolio match.
2. Instead it requires `amount_spent` = `0` (a sandbox never delivers), and records `business_check: waived:meta-sandbox:act_…` in the connection metadata.

What it does not change:

- The token must still carry `ads_read` and nothing outside `ads_read`/`public_profile`; `ads_management`, `business_management` and page permissions are still refused at validation and at binding.
- The account must still equal the approved `external_account_id`; the waiver value must name that same account (database check), exists only for `meta.ads`, and cannot be edited after insertion.
- A connection presenting the waiver is refused unless the active trial approval names exactly the same waiver; outside a trial approval it is refused.
- Endpoint allowlists, the trial request rule, egress pinning, windows and revocation are unchanged.

Approval sentence for the owner, if accepted: *"I approve META-SBX-2026-11-001: for trial approvals of meta.ads on act_1549531426935220 only, waive the business-portfolio match and the business/owner field reads, requiring zero spend instead. Valid until the Meta first trial is revoked."*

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
