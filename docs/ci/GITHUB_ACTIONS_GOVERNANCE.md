# GitHub Actions governance and usage audit

Read-only snapshot: 2026-11-24, around 00:25 America/Los_Angeles. Repository: `Mady356/threadflo`, private, owned by a user account. Main remained `8a84da0cf467e9940937805f78420a1aab0f3da0`. No branch protection, rulesets, workflow history, caches, artifacts, existing PRs, databases or deployments were changed by this audit.

## Required checks and merge safety

The successful [main branch API](https://api.github.com/repos/Mady356/threadflo/branches/main) response explicitly reports `protected: false`, `protection.enabled: false`, and `required_status_checks: { enforcement_level: "off", contexts: [], checks: [] }`. This is positive evidence that the branch metadata exposes no active required status check.

Detailed branch-protection, repository rulesets including parents, and effective branch rules each returned HTTP 403: `Upgrade to GitHub Pro or make this repository public to enable this feature.` These responses are recorded as inaccessible, **not** as successful empty ruleset results. Detailed merge-queue configuration therefore cannot be independently inspected through those endpoints. The repository owner is a user rather than an organization, so there is no organization-owned parent ruleset to query for this repository. Repository settings remain unchanged.

| Read | Result | Interpretation |
|---|---|---|
| `GET /repos/Mady356/threadflo/branches/main` | 200, unprotected, required contexts/checks empty | No active required checks reported by branch metadata |
| `GET /repos/Mady356/threadflo/branches/main/protection` | 403, private-repository plan restriction | Detailed settings unavailable |
| `GET /repos/Mady356/threadflo/rulesets?includes_parents=true` | 403, same restriction | Detailed repository/parent rulesets unavailable |
| `GET /repos/Mady356/threadflo/rules/branches/main` | 403, same restriction | Effective rule/merge-queue details unavailable |

Even with current enforcement off, the optimization preserves existing job check names. The Windows workflow receives every main-targeted PR event; it decides cheaply whether to start Windows, then publishes the stable `installer` gate on Ubuntu. This avoids the permanent pending check that an entire path-filtered workflow could leave if an owner requires it later. The gate must fail when selected work fails or when classification fails. An intentional skip passes only after successful classification. Different PR numbers and workflow names have different concurrency groups. Non-PR runs receive unique run-ID groups and do not cancel one another.

The GST workflow preserves `gst-review` on its existing path-matching PRs; it is not an always-present check and is not currently required. Do not configure it as required for every PR without first adding an always-present gate or broadening its event. Zoho's `isolated-acceptance` remains present on every main-targeted PR and its complete schema/integration/browser tests remain intact. Observability is scheduled/manual maintenance and has no PR check. If branch protection becomes available later, select the intended workflow-qualified check; the unmerged Source-faithful workflow also uses `isolated-acceptance` as a job name. No merge-queue trigger is removed or newly enabled by this PR.

Raw metadata and the exact failures are retained in [governance-status.json](evidence/governance-status.json).

## Remote inventory versus main

The Actions API lists five active workflow IDs; four files exist on main. A remote `active` workflow entry alone does not mean its file exists on main.

| Workflow | ID | On pinned main? | Events before this PR |
|---|---:|---|---|
| Bridge Windows installer | 382716332 | Yes | Main push and main-targeted PR with broad shared path filters; manual |
| Zoho Books integration | 404009111 | Yes | Filtered main/Zoho-branch pushes; every main-targeted PR; manual |
| GST compliance unit tests | 420711841 | Yes | Filtered main push; filtered PR without base-branch restriction; manual |
| Observability retention | 393430492 | Yes | Daily `17 2 * * *`; manual |
| Source-faithful migration | 426623751 | **No** | Filtered main/feature pushes; every main-targeted PR; manual, in its separate unmerged branch |

The source-faithful file was reviewed at exact feature head `23c520893f4c472e7cf87ece4776f38466280dab`, branch `codex/source-faithful-migration`. Its source is retained in [workflow-history-source-faithful.json](evidence/workflow-history-source-faithful.json). It is not imported into main or modified by this PR: its feature-specific scripts and migrations are outside this optimization's main baseline.

That workflow currently has no concurrency guard and keeps migration UI evidence for seven days. When its feature is integrated, apply the same PR-only cancellation policy and review a fourteen-day minimum for important migration evidence, retaining any longer release requirement. Preserve its provider simulations, Bridge, Zoho, accounting, retail, inventory, Purchase and GST regression commands; full disposable schema; migration effects/concurrency/source-reader suite; connected Production; connected Sales/catalogue; TypeScript/build; and actual review-screen browser checks. Its pre-existing explicit nonblocking upload/reporting behavior is recorded for review and is not copied into this PR's existing blocking evidence uploads.

See [governance-workflow-inventory.json](evidence/governance-workflow-inventory.json) for the complete remote inventory.

## Release and artifact boundary

None of the four pinned-main workflows or the reviewed Source-faithful workflow defines `release`, `push.tags`, or `merge_group` events. The successful tags and releases list calls both returned `[]`. Existing manual dispatch and main/feature branch push events are preserved; the optimization does not invent a release/publishing pipeline or remove any release/tag event.

The existing Windows output is named `Threadflo-Bridge-Windows-x64-development` and the step explicitly builds without publishing or signing. [The existing desktop acceptance guide](../BRIDGE_DESKTOP_IMPLEMENTATION.md) separately requires reviewed migration deployment, code signing, SmartScreen/update/rollback validation, dependency/configuration review and authorized live-accounting/hardware sign-off for production. Its x64 toolchain, PE verification, full regression/build procedure and SHA-256 installer checks remain unchanged. All normal unsigned development artifacts, including main push, PR and ordinary manual builds, use seven days. A manual tag-ref build (or a future explicitly declared release event) retains the existing fourteen-day baseline rather than shortening potential release evidence. Those non-PR invocations remain independent; this retention guard does not add a tag/release trigger or publish a release. No existing signed release artifact or required security/migration evidence is deleted or shortened.

Zoho's important isolated acceptance evidence remains fourteen days, including failure evidence and the existing blocking upload behavior. GST and observability upload no artifacts. Changing retention affects newly uploaded artifacts only; it does not delete historical artifacts, erase accrued storage usage or immediately solve a current quota block.

## Historical Windows usage and superseded runs

The bounded first-100-run snapshot returned 29 Bridge Windows runs, 28 completed. Their completed elapsed workflow time totals 467.0 minutes, with a median of 21.3 minutes. This is elapsed run metadata, **not** a GitHub billing statement or a complete immutable history. No historical job was rerun for this audit.

Two current completed jobs provide actual runner timestamps:

| PR / run | Job | Windows runtime | Build/regression/checksum outcome |
|---|---:|---:|---|
| Security PR37 / [45351075915](https://github.com/Mady356/threadflo/actions/runs/45351075915) | 138297370727 | 21m 55s | Passed; later artifact upload failed |
| Purchase PR21 / [45352649786](https://github.com/Mady356/threadflo/actions/runs/45352649786) | 138302645837 | 21m 15s | Passed; later artifact upload failed |

The snapshot contains four completed Windows runs on security PR37 totaling **91.4 elapsed minutes**, plus one run still in progress at the snapshot. Two successive security runs started at 07:46:54 and 07:50:14 UTC, and the older run continued until 08:09:22 UTC: 19m 08s of overlapping superseded work. Other captured PR sequences also overlap. Pairwise overlap durations must not be summed because triple overlaps would be double counted. Later jobs reads for three initially listed runs returned 404; the original list observations remain labeled as a snapshot. This audit deleted no run.

The exact PR37 snapshot was head `0859733c4f32a3e49ba71104039f45e561d1e4cf` (82 changed paths), and PR21 was `6a85a1105e02bb4f9e7238085565b34e60b52ff1` (578 changed paths). Both target the same pinned main. PR21 includes genuine Bridge engine/service/regression changes, so its complete PR must continue to select the Windows workload; its 21m 15s runtime illustrates workload cost and is not counted as avoidable. File metadata is retained for offline dependency/path replay; neither existing PR is modified.

## Estimated savings

- Each unrelated PR update selected by the old coarse path list avoids roughly **21–24 Windows minutes**, replaced by Ubuntu classification/status work and, for source changes, the preserved global type check. Ten such updates would avoid roughly **210–240 Windows minutes** before subtracting that cheaper work. This is a scenario estimate, not a dollar-price or guaranteed monthly percentage.
- The four completed security runs in the captured snapshot are a concrete **91.4-minute** opportunity. [Offline replay](evidence/workflow-selection-validation.json) verifies that the complete current PR37 changes are installer-irrelevant, including semantic package-script changes; a root `package.json` filename match alone is insufficient. Historical PR14/15/21 remain Windows-eligible because their complete diffs include genuine Bridge or shared dependencies, and are excluded from this avoidable-work estimate.
- PR-only cancellation saves the remaining runtime of superseded runs. Exact savings depend on when a newer commit arrives and cancellation latency. Manual, production/main and release runs are not included in this cancellation estimate.
- For a steady equal output rate and artifact size, seven-day development retention instead of fourteen days reduces that artifact class's retained byte-days by **50%**. Overall storage savings cannot be inferred without artifact sizes, the release mix and the account's other repositories/packages. Important acceptance evidence remains fourteen days.

The normalized first-100-run sample, selected timestamped jobs, overlaps, and arithmetic are in [workflow-history-sample.json](evidence/workflow-history-sample.json), [workflow-history-selected-jobs.json](evidence/workflow-history-selected-jobs.json), and [workflow-history-estimate.json](evidence/workflow-history-estimate.json). No expensive Windows build, manual workflow dispatch, deletion, merge or deployment was used to validate the optimization.
