# Six-provider actual test environments

The unified candidate supports offline test-data planning, synthetic collection and release verification. The operator launcher is included as `npm run research:local-env` with live mode, provider client secrets and production identity removed. The keychain seeding-token helper, pilot applications and account-specific trial records remain on [the reviewed trial source](https://github.com/Mady356/threadflo/tree/ce7db1e4/docs/integrations/research/provider-trials). The historical provider setup instructions below require separate release authorization. The candidate rejects live seeding, merchant Meta access and the Meta business-check waiver. Its supplied proxy has no permitted external destinations.

29 November 2026 · Branch `claude/research-provider-test-env` from PR #50 head `a2af4ca920fd90fa954e32d4d53d79cc9759419b`. Local preparation only. No provider was contacted, no account was created, nothing hosted was migrated and the Tally Azure VM was not touched. Fixture and local PostgreSQL results are **not** provider acceptance.

| Document | Contents |
| --- | --- |
| [Owner checklist](owner-checklist.md) | Every unavoidable owner action, in one pass |
| [First trial findings](first-trial-findings.md) | Sanitized outcomes and adapter findings from the Zoho, Shopify and Meta trials |
| [Provider setup](provider-setup.md) | Per-provider A/B/C/D task split, setup steps, seeding commands |
| [Access requests](access-requests.md) | Drafted messages for Delhivery, Razorpay and Shiprocket |
| [Local trial environment](local-trial-environment.md) | Whether a protected local environment meets the gates, and what it costs |
| [Approval templates](approval-templates.sql) | Owner SQL for each provider's account-specific approval |
| [Expected results](manifest/expected-results.json) · [Seed plan](manifest/seed-plan.json) | Threadflo Test Textiles manifest |

## 1. Shared environment status

Revised 29 November 2026 for the **local** environment the owner chose. Details: [local trial environment](local-trial-environment.md). Release check: [release verification](release-verification.md).

| Requirement | Status |
| --- | --- |
| Dedicated research PostgreSQL | **Configured**: isolated container `127.0.0.1:56432`, migrations 001–015, no fixture marker, separate from `.research-dev`. |
| Explorer, independent identity broker | Launcher ready (`research:local -- web`, production build, HTTPS `research.localhost:8443`). Waiting on owner L2 (identity project) and L3 (certificate trust). |
| Separate worker/web/broker/retention identities | **Configured**: `ttt_web`, `ttt_broker`, `ttt_retention`, release-scoped `rw_<commit12>`; migration-era generic logins disabled. |
| Worker-only provider credentials, protected secrets | **Configured**: Keychain → collector container only; web refuses worker secrets. |
| Release-specific runtime credentials, deployment verification | **Implemented and rehearsed** (reproducible bundles, `verify` with zero problems). Recording a local deployment needs owner approval of the [limited exception](release-verification.md). |
| HTTPS OAuth callback | `https://research.localhost:8443/api/internal/research/oauth/callback` (browser redirect only). |
| Provider network restrictions | **Implemented and tested**: collector on an internal Docker network, one-provider exact-host egress proxy, transport requires the proxy. |
| Account-specific authorization | Implemented for all six (section 5). |
| Evidence, checkpoints, retention, revocation, backup | Existing store procedures; `emergency-stop` and `backup` commands added; backup rehearsed, restore not rehearsed this round. |
| Real transport in the synthetic launcher | Still refused. |

## 2. Incremental cost estimates

| Option | Monthly increment | Notes |
| --- | --- | --- |
| Protected local trial (recommended first) | **$0** | Existing Mac, PostgreSQL 17 and Docker. Requires a recorded decision accepting owner-operated local attestation for disposable test accounts only. |
| Minimal hosted (previous proposal) | ~$37–49 + backups/logs/tax | $12 web VM, $25 dedicated Supabase Micro, on-demand collector (~$0.10–0.40), optional $12 broker VM. |
| Provider accounts | $0 expected | Zoho Books Free plan, Shopify development store, Razorpay test mode, Shiprocket free plan (no wallet top-up), Delhivery staging, Meta sandbox ad account. Each to be confirmed at signup. |

Existing resources audited: Vercel account `mady356` (six projects, production `app.threadflo.in`; unsuitable for the collector because it cannot enforce egress); one AWS IAM user with no EC2/ECS read permissions (could not audit capacity); Supabase MCP bound to the disposable project `ddteq…` (operational schema; never a research store); Azure CLI not installed and Azure deliberately not accessed.

## 3. Fictional business

`scripts/research/provider-test-data/business.ts` defines Threadflo Test Textiles: 5 products / 9 variants with SKUs and supplier article codes, 2 locations, 4 customers, 2 suppliers, 6 orders (discount, partial refund + credit note, cancellation + full refund, split shipment, failed payment, no-SKU line), tracking references, 2 paused campaigns with UTM tags, and deliberate gaps: a missing supplier article, a duplicate barcode, an accounting SKU without its last hyphen, two customers with the same name, a parcel with no tracking. `expectedResults()` derives the manifest; unsupported scenarios are listed per provider rather than fabricated (for example GST lines without a GSTIN, settlements in Razorpay test mode, Shiprocket scans without a booking, Meta Insights without delivery).

## 4. Setup scripts

`npm run research:seed -- plan` writes the manifest. `apply shopify|zoho|razorpay` seeds a named disposable account with a separate, write-capable **seeding** token supplied by environment. Each apply verifies the target (development store / organization name / `rzp_test_` key) and suppresses receipts, fulfilment notifications, refund notifications and invoice email. Shiprocket, Delhivery and Meta remain plan-only until their access is granted (see [provider setup](provider-setup.md)). The collector never reads these files.

## 5. Account-specific authorization (implemented)

- **Migration 015** extends the owner-only `research.trial_provider_approvals` to `shopify.research`, `razorpay.research`, `shiprocket`, `delhivery.staging` and `meta.ads`, with a per-provider account format and fixed origin (`*.myshopify.com`, `api/auth.razorpay.com`, `apiv2.shiprocket.in`, `staging-express.delhivery.com`, `graph.facebook.com`). Shiprocket and Delhivery approvals **must** carry an owner `broad_credential_exception` (their tokens cannot be proven read-only); no other provider may. Production Delhivery is not admissible.
- Binding a connection to an approval requires that provider's narrow verified enrollment: Shopify ⊆ `read_products, read_orders, read_locations, read_inventory`; Razorpay exactly `read_only`; Meta `ads_read` (+`public_profile`) only; Shiprocket/Delhivery no claimed scopes. Scope edits, rebinding and un-revoking are refused. Collector sessions cannot create live intent for any of these providers.
- **`lib/research/trial-rules.ts`** admits, per provider, only the token grant, identity call and the approved dataset reads with the exact approved window, on top of each adapter's own allowlist. Writes, bookings, pickups, wallet, async Insights jobs, breakdowns, settlements and other accounts are refused.
- Shopify trial OAuth requests only the four reviewed scopes; customer data and `read_all_orders` require a separate review. Token-provider enrollment (`connect`) is admitted only while the approval's enrollment window is open and only for the approved account and exception reference. Shiprocket's transient login is checked by the same rule.
- New `delhivery.staging` adapter: same parsing and cohort rules as `delhivery`, fixed staging origin, no production fallback.
- Zoho and Tally behaviour is unchanged (`first-trial-authority` I01–I07 pass).

## 6. Readiness matrix

| Provider | Environment prepared | Account available | Test data prepared | Research authorization ready | Real API access verified | First dataset collected | Remaining blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Zoho Books | Local, pending callback host | No | Yes (seeder + manifest) | Yes (existing two-stage) | No | No | Disposable org; server-based client in `api-console.zoho.in`; callback host decision |
| Shopify | Local, pending callback host | No | Yes (seeder + manifest) | Yes (new) | No | No | Dev Dashboard org + dev store; research app and seeding app; protected customer data level for order reads |
| Razorpay | Local | No | Partly (orders/refunds seeder; payments need test checkout) | Yes (new) | No | No | Test-mode account; **Technology Partner approval for `read_only` OAuth** |
| Shiprocket | Local | No | Plan only | Yes (new, needs exception) | No | No | No sandbox; API user module limits; written approval of broad token; notifications off |
| Delhivery | Local (staging adapter) | No | Plan only | Yes (new, needs exception) | No | No | Delhivery-issued staging account, token and AWBs |
| Meta Ads | Local | No | Plan only | Yes (new) | No | No | Developer app + sandbox ad account; `ads_read` token; seeding token for paused sandbox campaigns |

## 7. Owner actions and 8. external requests

See the single [owner checklist](owner-checklist.md) and the [drafted access requests](access-requests.md).

## 9. Next executable trial steps

1. Owner decides the callback/attestation option ([local environment](local-trial-environment.md#decision-needed)).
2. Owner completes checklist block 1 (Zoho) and block 2 (Shopify) — about 30 minutes in total — and approves the named disposable org and dev store by name in chat.
3. I run `research:seed apply zoho …` and `apply shopify …`, then record the seeding day.
4. Owner runs the Zoho approval template (identity stage), I run enrollment through Explorer, owner binds the connection, I run reauthorization and a one-day invoice collection, then compare against `manifest/expected-results.json` (4 invoices).
5. Same for Shopify with `orders` on the seeding day (6 orders), then the negative-account and expiry tests.
6. Razorpay, Shiprocket, Delhivery and Meta proceed independently as each external approval arrives.

## 10. Acceptance and regression

`npm run test:research:ci`: **33/33 suites** (the original 31, plus `egress-isolation` 7/7 and `provider-test-data` 5/5), including lint (0 errors) using this worktree's own config. That config now has `"root": true`, so a nested worktree no longer inherits its parent's config. Also passing: `provider-trial-authority` 14/14 and `first-trial-authority` 7/7. Re-run after the last edits: egress 7/7, seeds 5/5, TypeScript and lint clean. Evidence: [provider-trial-results.json](../evidence/provider-trial-results.json). This is local acceptance only; no provider was contacted, and remote CI on [#52](https://github.com/Mady356/threadflo/pull/52) is separate.

### Seeder safety review

| Risk | Control |
| --- | --- |
| Production or other accounts | `SEED_APPROVED_ACCOUNT` must exactly equal `shopify:<domain>`, `zoho:<dc>:<org>` or `razorpay:test:<key id>`, plus a live check: Shopify `plan.partnerDevelopment` and business name; Zoho organization ID, name and currency. A missing field fails closed. |
| Real money | Shopify development stores cannot take real payments (manual gateway only). Razorpay accepts only `rzp_test_` keys. Zoho payments are bookkeeping entries. |
| Shipments | No booking code exists. Shiprocket, Delhivery and Meta are plan-only, and a source check (S04) asserts that no courier, AWB, pickup, wallet or campaign-creation endpoint appears in the seeder. Shopify fulfilments are records only. |
| Customer notifications | Shopify `sendReceipt`, `sendFulfillmentReceipt`, `notifyCustomer` and refund `notify` are all false. Zoho invoices are created with `send=false`. Every customer email uses the undeliverable `.invalid` domain. The owner also turns off store and organization notifications (checklist S2/Z1). |
| Secrets | Read from the environment or Keychain only; never argv or logs. Apply logs hold provider IDs only (S03/S04). |

## 11. Proposed Brain update

INT-RESEARCH-09 (proposed): the account-specific first-trial authority now covers Zoho Books, Tally, Shopify, Razorpay, Shiprocket, Delhivery (staging origin only) and Meta Ads, each with an exact account format, fixed origin, provider-specific verified binding and reviewed request rule; there is still no generic live switch. Shiprocket and Delhivery trials require a recorded broad-credential exception. Threadflo Test Textiles is the single fictional business across providers, seeded by separate test-only tools and never by the collector. Recommended first environment: a protected local trial on the owner's machine, subject to an explicit decision on owner-operated attestation for disposable accounts. No real provider access, hosted migration, paid provisioning or Tally VM change has occurred. TallyPrime research-transport acceptance remains last.
