# Agent 5 delivery and verification

Verified 27 November 2026, continuing the unfinished INT-RESEARCH-07 implementation. Branch `codex/research-meta-ads`; requested foundation base `d5d4462969862c7f8bd4ca2fed9d52edaf62201b`. The PR targets `codex/integration-research-foundation` while foundation PR #45 is open. Exact delivered head and PR URL are returned in the chat and PR metadata.

## Delivered

- Version-pinned `meta.ads` adapter registered through the shared registry: 23 datasets (account, eight configuration edges, activities and 13 fixed report definitions).
- Multiple-account/business validation, strict least-grant acceptance, endpoint/query guards, bounded reports and cursors, native payloads, report identities, attribution/availability annotations and metric revision history.
- Provider simulator, fixtures, evidence-only product/campaign/billing analyses, shared contract and end-to-end acceptance tests.
- [Coverage matrix](README.md#capability-classification), [E01–E15 matrix](03-experiments.md), [official references and permission matrix](01-sources-and-permissions.md), [attribution limitations](05-insights-and-attribution.md), [onboarding and shared issues](08-onboarding-and-contract-issues.md), and [proposed Brain update](09-proposed-brain-update.md).

All three required Brain documents were accessible and reviewed, including INT-RESEARCH-01 through 07. The proposed update is a repository artifact; no Brain document was changed.

## Automated verification

| Command/check | Result | Evidence |
| --- | --- | --- |
| `npm run test:research:meta-ads` | 27/27 provider checks PASS, including shared collection/versioning/profiling/comparison/document storage | [Provider acceptance](evidence/acceptance-results.json) |
| `runAdapterContract` within provider suite | 28 checks, zero failures; 23 datasets | M01 in provider acceptance |
| E01–E15 fixture/discovery analyses | 15/15 reported; 13 synthetic verified, two documented only; zero live-verified experiments | [Experiment results](evidence/experiments.json) |
| `npm run test:research` | 37/37 shared foundation checks PASS after final adapter registration | [Foundation acceptance](evidence/foundation-acceptance-results.json) |
| `npx tsc --noEmit --pretty false` | PASS, whole repository | Executed from provider worktree |
| `npx eslint lib/research/adapters/meta-ads.ts lib/research/adapters/index.ts scripts/research/meta-ads --ext .ts,.mts,.cjs` | PASS | Executed from provider worktree |
| `git diff --check` | PASS | Executed before commit |
| Provider suite on newer foundation `dd2622ab10237f0591039d7d216effeafe3affe5` | 27/27 PASS; adapter and simulator byte-identical | [Compatibility run and exact harness diff](evidence/foundation-compatibility.json) |

The newer-foundation verification used a separate temporary worktree and its worker-backed `testing.ts` lifecycle harness. Three copied-test adjustments were needed: fixture-test mode instead of the legacy credential key; lifecycle imports routed through `testing.ts`; and assertion of the stable `mutation_blocked` code because queued errors are rehydrated as `ResearchError`. The original delivery first passed 25/26 with only that error-class assertion differing, then 26/26 with the corrected harness. After the security follow-up, all 27 checks pass with the same documented harness adaptations. This verifies the Meta adapter against that exact foundation, not integration of every provider or the normal web/worker fixture dispatcher.

The database suites use disposable local PostgreSQL clusters. The desktop sandbox refuses PostgreSQL shared-memory initialization, so these commands ran with sandbox escalation; no hosted database was used. Relative fixture dates are deliberate. The generated evidence is synthetic and cannot establish merchant coverage, app approval or production API compatibility.

Independent review prompted an additional security fix: Meta errors now contain fixed diagnostics and bounded numeric codes, never raw provider messages or unknown permission strings. Rejected creative URLs and document transport errors are similarly replaced with fixed messages; health diagnostics normalize account status. M27 injects synthetic secrets and email addresses into five error-envelope variants, permission names, three URL components and transport exceptions. It exercises direct calls and the shared worker/lifecycle, checks persisted errors/status/audit and captured logs, and confirms rejected responses produce no source records, versions, observations, checkpoints or documents.

## Explorer verification

Flow: unchanged Research Explorer → datasets → a report with two observed metric versions → masked targeting → field profile → stored original creative document. [Browser evidence](evidence/browser-results.json) records seven screenshots at desktop 1600×1100 and mobile 390×844.

Page identity, meaningful content, absence of framework overlays, interaction results, zero page errors and zero failed research API responses were verified. No external browser request occurred. Four unrelated shell requests (`workspace/bootstrap` and `item-naming`) returned 503 because no operational database was configured. The shared mobile tables retain horizontal scrolling.

The Browser plugin was unavailable; Playwright used installed Chrome. Reproduce with `node --import tsx scripts/research/meta-ads/dev.mts`, then `node scripts/research/meta-ads/browser.cjs`. This disposable harness pre-seeds synthetic connections and development auth, injects the provider simulator into the unchanged shared collector, and removes the temporary database on shutdown. It does not verify the login flow or the standard worker's Meta fixture dispatch. Provider connect, document retrieval and disconnect are separately exercised through shared lifecycle acceptance tests.

## Remaining access and integration blockers

No live advertiser connection, business credential, account review, campaign change, message retrieval, tracking-event submission, operational write, merge or deployment occurred. All actual-account experiments remain access blocked until explicit consent and the newer reviewed credential/security gates are integrated.

Actual Meta app review, advanced access/business verification, account tasks, data availability, signed asset hosts and billing arrangements are unverified. Organic integration is discovery only. Full catalog membership, original monthly invoices and video originals are unimplemented; eligible owner exports can use the shared file intake. Async Insights creation remains blocked because the POST action has not received a reviewed narrow contract exception.

Attribution reports are provider claims; purchases are not verified Shopify orders. Requested attribution keys and effective ad-set values differ. Suppressed/absent cells are unknown, reach/frequency/ratios and overlapping windows are non-additive, and spend plus its corresponding bill is duplicate evidence rather than two expenses. Different report scopes remain separate identities. Re-fetching uses a local 28-day overlap policy without promising permanent historical finality.

Agent 1 is coordinating newer-foundation integration independently. This branch does not change shared authentication, HTTP/credential handling, collection, storage, profiles, comparisons or Explorer. The permitted registry import/register and the provider test npm script are its only shared implementation edits. The [shared issues](08-onboarding-and-contract-issues.md) identify worker fixture dispatch, OAuth account selection, async report submission, CDN diversity and unchanged-observation provenance for reviewed follow-up.
