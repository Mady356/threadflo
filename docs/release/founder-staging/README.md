# Founder staging release

The integration candidate targets the permanent `staging` branch. The initial staging baseline is `9251ff755e3706e0942d522093c8e179ae0d15a5`. The application revision for the December 11 rehearsal is `375a36b09a0f851c57c5ef59b1f26ef7e77df618`. Founder installation requires the same revision to pass the hosted checks below.

## Inclusion and conflict ledger

[Per-source matrix](source-matrix.tsv) · [Commit and parent ledger](integration-commits.tsv) · [Earlier per-file integration evidence](../../integration/unified-v3/source-ledger.json)

The matrix joins live Git heads to PR source SHAs, including closed PRs. For each source it records ancestry, the merge base, changed path counts, resulting blob equality, SQL paths and evidence files. For a moving base that already contains the source, the comparison uses the previous candidate or the source parent. Identical path counts include deletions retained at both ends. A later edit may preserve, extend or supersede an earlier behavior. Counts alone cannot establish functional parity. A test path identifies available evidence and does not count as a passing result. PR 94 does not exist as a pull request.

| Integration group | Source and conflict resolution | Availability |
| --- | --- | --- |
| Identity, onboarding, roles, business isolation, private storage, accounting, GST and invoice contracts | Inherited merchant closure `568c5b5c` and its migration chain. Preserved prior role checks and original transaction histories. | Merchant testing subject to hosted auth and migration checks |
| Masters, suppliers, customers, workers, piece identity, returns, pricing and import | #102 per-colourway stock and price, scanner lookup and Purchase fixes. Stock, catalogue and transaction changes retained in the shared merchant source `6b8d5f05`. | Core |
| Purchase, Sales, Production and job work | #100 interruption proof and #103 batched catalogue reads were already parents of `6b8d5f05`. Retained selected-piece finance and recovery paths. | Core |
| Barcode, scanner, printing and Bridge | Earlier scanner and desktop redesign incorporated in merchant baseline. Preserve printer and native Bridge provider acceptance as separate gates. | Scanner core, Bridge controlled |
| Vision, Jev, cap verification, Product Passport, hosted workers and OCR | #104 merged from `b8ead362`. Invoice provider keeps staging-only key selection. Advertising fixture transport, product-stock investigation and service-tier restrictions coexist. Worker and app scope must match. | Supervised, opt-in; simulated provider coverage only |
| Intelligence foundation, stock, orders, cash and advertising | #79, #81, #83–85, #87, #89–92, #98, #101. Integrated the stack at #101 before adding cash sample and the separate advertising stack. Retained provider isolation and all prior Vercel deployment exclusions. | Controlled; synthetic data and human approval |
| Internal Control Room, Living Map, support and observability | #82 and #86 carry the engineering stack. Preserved PR and push-specific CI source identity checks, recent-clock fixtures, provider failure checks and expired-lease recovery tests. | Founder only |
| Communications, external intelligence and geographic experiments | #88 and remote pretrained fixtures, #93, #96, #97, #99. Combined exact internal routes without widening the merchant shell fallback. Preserved research ignore paths and scripts. The signal test now applies the later dated-buyer rule. | Founder or operator; fixtures |
| PWA and CI | #95 fast PR checks and #105 credentialed protected-origin requests. The service worker retains four static assets, the release check rejects redirects, and #105 browser checks cover credentialed requests. | Core; installed-device acceptance pending |

Retain divergent historical heads for traceability. The source matrix identifies them individually. The unresolved V3 recovery snapshot contains conflict markers. Sales A's historical migration is explicitly excluded by the migration acceptance suite. Live provider trials, account-specific approvals, unfinished local Storefront work and raw independent working trees are outside this release. Earlier source-faithful Bridge changes edit migration history and require a forward-compatible replay before adoption. See the prior unified ledger for selectively incorporated provider research. Residual differences in earlier engineering, Vision and Bridge histories still need behavioral review where the ledger does not establish parity.

## Release process

1. Develop on independent branches and target `staging` with a PR. Record the base, full source SHA, applicable Brain decision, migrations, feature gate and test results. For stacked work, link the prerequisite PRs and compare each head with its own base.
2. Fetch live heads before review and before publishing. Check `git merge-base --is-ancestor`, review three-way diffs, and compare the resulting files. Preserve both histories in merge commits. Review a new upstream commit separately from the candidate already under test.
3. Run `npm ci`, `node scripts/ci/fast-checks.mjs`, lint, a production-mode build, feature suites and synthetic connected acceptance on a fixed checkout. Include clean database installation and an upgrade with persisted witnesses. Record any skipped suite and the exact SHA. Keep generated Next configuration and private fixture credentials out of the PR.
4. Merge reviewed changes into staging. The production-linked Vercel project tracks main. Git deployment exclusions hold the staging and consolidation refs. The isolated staging project currently uses explicit Preview deployments. Bind only project `prj_7yQntF4t7HHzHEwDO8Mr4CcJj4z7` in team `team_X9ojBSiR6rCGtpB1viq9Uumg`. Verify SSO for all deployments, the Preview operating mode, and the public Supabase host `sfspqwxkkurnajxywekc.supabase.co` before deploying.
5. For a schema change, compare the target ledger and role/ownership state, inspect aggregate data and concurrent work, rehearse the exact forward changes, and record an available recovery point. Apply only the verified pending staging migrations. Keep separate research storage and its migrations isolated. Recheck tenant scope, private storage, worker privileges, writes and retries.
6. Record the previous staging deployment ID. Deploy the reviewed commit to Preview in the staging project, verify the deployment SHA and test it behind SSO. Assign the permanent hostname only after confirming project ownership, isolated auth callbacks and release identity. Record the assignment and both deployment IDs.
7. Test on the same protected HTTPS origin across two deployments. Verify the installed shell offers an explicit refresh, retains drafts, defers during unresolved work, and recovers offline. Confirm on Android and iPhone. Founder acceptance should identify the exact deployment and any held optional capability.
8. For application rollback, reassign the protected staging alias to the recorded compatible prior deployment and recheck auth and release identity. Preserve forward database history. If the previous binary cannot read the new schema, hold the rollout and use the rehearsed recovery procedure.
9. Propose the founder-accepted SHA for main in a separate review. Production promotion requires explicit founder approval, a production-specific migration and rollback review, and its own deployment verification.

GitHub reported that repository rulesets require a plan upgrade or public visibility. The private repository therefore relies on review discipline for staging unless a supported protection mechanism becomes available. The staging Vercel project separately enforces SSO.

## Phone installation

After the stable hostname and build have passed hosted verification, open the protected origin in Safari on iPhone or Chrome on Android. Complete Vercel authentication, confirm the Staging label, and use the synthetic founder account.

- **iPhone:** Safari → Share → Add to Home Screen → enable Open as Web App if shown → Add. Launch the icon and verify the staging account.
- **Android:** Chrome → menu → Install app or Add to Home screen → Install. The application also exposes More → Settings → Install threadflo when supported.
- **Updates:** Reopen the installed app on the same origin. On an idle screen accept the offered refresh. Keep drafts and unresolved transactions intact during the test. Record actual camera permission, fallback barcode entry, standalone launch, network loss, session restoration and cross-tab logout on each physical device.
