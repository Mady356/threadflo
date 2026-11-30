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

## Authorization package awaiting owner approval (prepared 2026-11-30)

| Record | Exact values |
| --- | --- |
| Release | commit `74c8f860c42be0b454a21ca824a7d6e7414c89cb`, build digest `sha256:0700c23673791127ab354a7d0508c1e2895c0bf1c77ed64f7f9bf357f70bd9cf`, worker login `rw_74c8f860c42b`, reviewer verification `local-verify:sha256:5018e693bcde9bb34b5aa9bd9488c05e1d4add75aa0a9e80ef686e5f4257e5be` (zero problems; egress allowlist = `graph.facebook.com` only; verified with live disabled) |
| Schema | research DB at schema 16 (migration 016 applied 2026-11-30) |
| Deployment | environment `local-mac-ttt`, expires 24 hours after recording |
| Tenant | `Threadflo Test Textiles (Meta sandbox)`, consent reference `owner-chat-2026-11-30-meta`, consent 7 days, retention until 2026-12-31 |
| Researcher grant | owner, `read, manage, import` on this tenant, 7 days |
| Provider approval | `meta.ads`, adapter 0.1.0, account `act_1549531426935220`, origin `https://graph.facebook.com`, datasets `ad_account` and `campaigns` (full) and `insights_account_daily` for 2026-11-29 (inclusive), `business_check_exception = 'meta-sandbox:act_1549531426935220'` (META-SBX-2026-11-001), enrollment open 30 minutes, expires 24 hours |
| Live reference | `meta-sbx-2026-11-30`; collector session with `RESEARCH_LIVE_PROVIDERS=meta.ads`, egress to `graph.facebook.com` only; the Explorer restarted on this release with the same provider list |
| Credential | owner-generated token with **ads_read only** (Customize → Tools → Get Access Token), entered only in the Explorer's connect form together with the waiver value; never in chat or a screenshot. A token carrying `ads_management`, `business_management` or page permissions is refused at validation. |
| Provider calls admitted | `/me/permissions`, `GET act_1549531426935220` (account fields without `business`/`owner`), `GET act_…/campaigns`, `GET act_…/insights` (level account, daily, 2026-11-29). GET only; nothing else. |
| Expected | 1 account (INR, Asia/Kolkata, amount_spent 0), 2 PAUSED campaigns (`120330000260610401`, `120330000260613501`), **0** Insights rows |
| Negative checks after the run | Insights for 2026-11-28 refused; an unapproved dataset refused; revocation refuses the next run; emergency stop |
| Not covered | Ads, creatives and Pages (none exist); spend and delivery (a sandbox never delivers); the business-portfolio match (waived) |

Approval sentence for the owner, if accepted: *"I approve the Meta sandbox first trial package as written (release 74c8f860, act_1549531426935220, live reference meta-sbx-2026-11-30)."*

## Progress (30 November 2026)

- Owner approved the package as written. Recorded: tenant `e1e4c9cd…`, 7-day grant, deployment for `74c8f860`, approval `934a239d…` (waiver attached), live reference `meta-sbx-2026-11-30`. Explorer and collector restarted on the release with `meta.ads` live.
- **Enrollment (01:01 UTC) refused.** Owner's token from Customize → Tools → Get Access Token: User token, scopes `ads_read, public_profile`, granular `ads_read` "applies to all objects", valid. Two egress connections, both to `graph.facebook.com`. The Explorer showed only "The provider rejected these credentials."
- **Owner-approved diagnostic probe** (two read-only GETs, outside the collector, token removed from Keychain afterwards): `/me/permissions` = `ads_read`, `public_profile` granted; `GET act_1549531426935220` = `(#200) Ad account owner has NOT grant ads_management or ads_read permission`. An app sandbox ad account is reachable only by a token issued from its own row in the app dashboard, and that token also carries `ads_management` and page permissions, which the adapter refuses.
- **Finding (diagnostics):** the connect path replaces the adapter's sanitized message ("Meta permission error (code 200) …") with "The provider rejected these credentials.", so the cause needed a probe outside Threadflo. Keep the sanitized code in the operation error and audit detail.

## Decision: Meta paused at seeding (owner, 30 November 2026)

The sandbox cannot be read with an `ads_read`-only token, so the live read path stays unverified: ad account fields, campaign paging, the business-portfolio match and Insights parsing are covered by fixtures only. A real zero-spend ad account would prove everything except Insights, which needs real spend. The owner chose to pause Meta and verify it with the first consenting merchant under a narrow read-only trial (system-user or Facebook Login for Business token, `ads_read` only, portfolio match enforced, no waiver).

- Emergency stop at about 01:10 UTC: collector and proxy stopped, 0 active approvals, live authorization removed, no Meta connection stored. Explorer stopped.
- META-SBX-2026-11-001 is moot (its approval is revoked); the waiver code stays inert unless a new owner-approved row carries it.
- Owner clean-up when convenient: the sandbox ad account and its two PAUSED campaigns can stay (they never deliver); remove the app's user token grant under Facebook Settings → Business integrations if desired.
- Before merchant use: surface the adapter's sanitized error code in connect failures (finding above).
