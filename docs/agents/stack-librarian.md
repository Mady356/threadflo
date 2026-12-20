# Stack Librarian (HQ agent, first version)

> **Where it runs now.** A founder can run this from HQ as a read-only job on the Mac queue ("Check PR stacks" on Work), with both approvals and no agent. See [Steward jobs](../architecture/hq-shared-worker.md#steward-jobs-four-read-only-checks). The job sends HQ a short report only. This engine's proposals are not recorded anywhere, and the sections below that say there is no route, worker or UI describe the engine before that.

**Status: design and implementation with synthetic test evidence. Not activated, not deployed, never run against the real repository.**

The Stack Librarian maps stacked pull requests: which PR builds on which, whose recorded base is stale, which have no review, which have failing, blocked or missing checks, which closed PRs were folded into a merged consolidation, and where two open stacks touch the same branch lineage. Given two snapshots it reports what changed since the last visit. It returns findings plus `record_output` proposals and never acts.

The design was **not checked against Brain decisions**: the Threadflo Brain (Google Drive) was not reachable from the build environment.

## Code

| Path                                                      | Role                                                                                      |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `lib/living-map/agents/stack-librarian/librarian.ts`      | `analyzeStacks(current, previous?, options)`, `diffSnapshots`, `checkState`: pure, no I/O |
| `lib/living-map/agents/stack-librarian/types.ts`          | Snapshot and report types                                                                 |
| `lib/living-map/agents/shared/ledger-records.ts`          | Shared `record_output` proposal builder                                                   |
| `scripts/hq-agents/snapshot-github.mjs`                   | Gated snapshot builder (read-only `gh api` REST GET)                                      |
| `scripts/hq-agents/analyze.ts`                            | Offline CLI: reads local snapshot files, prints JSON                                      |
| `fixtures/agents/stack-librarian/{current,previous}.json` | Synthetic snapshots                                                                       |
| `fixtures/agents/stack-librarian/github-responses.json`   | Synthetic REST responses for the builder test                                             |

## Input: snapshot shape (`schemaVersion: 1`)

`{ capturedAt, repository?, defaultBranch, branches: [{ name, sha }], pulls: [...], collectionNotes? }`. Each pull:

| Field                                        | Meaning                                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `number`, `title`, `body`                    | Title and body are **untrusted data**. No finding depends on them.                                                     |
| `state` (`open`/`closed`), `draft`, `merged` |                                                                                                                        |
| `head`, `base`                               | `{ ref, sha }`. `base.sha` is the base commit GitHub recorded for the PR.                                              |
| `updatedAt`                                  |                                                                                                                        |
| `checks`                                     | Check runs `{ name, status, conclusion, annotations?, blockedBeforeStart? }`; `[]` = none exist; `null` = not fetched. |
| `reviewCount`                                | Submitted reviews; `null` = not fetched.                                                                               |
| `commits`                                    | `{ ahead, behind }` against the current base head; `null` values = unknown.                                            |
| `containedIn`                                | Branches whose history contains the head SHA; `null` = not checked.                                                    |

## Output

- `stacks[]`: one tree per root PR with each node's `baseChain` (e.g. `feat/b → feat/a → main`), parents and children. Only open PRs form stacks.
- `findings[]` (fingerprinted `caseKey` + `revision`, `subject`, related `pulls`, `status`, `reasonCodes`, `evidence`, `authorizedActions: []`):
  - `stale_base`: recorded base SHA differs from the base branch's current head (or the parent PR's head).
  - `no_review` (attention; informational for drafts), `review_unknown`.
  - `checks_failing` (ran and failed), `checks_blocked_before_start` (`startup_failure`, an explicit `blockedBeforeStart`, or a failure-level annotation with GitHub's billing/spending-limit wording), `checks_absent`, `checks_unknown`. A real failure next to a blocked job is still `checks_failing`.
  - `closed_contained_in_merge` (head inside the default branch or a merged PR's head), `closed_not_contained` (possibly lost work), `closed_containment_unknown`.
  - `stack_overlap`: two open stacks share a non-default root base, or a head in one stack is already inside a branch of another.
  - `stack_ambiguous_parent`, `stack_cycle`: the librarian abstains instead of guessing.
- `checkStates`: per PR.
- `sinceLastVisit` (when a previous snapshot is given): `new`, `closed`, `merged`, `reopened`, `retargeted`, `newly_failing` (detail says whether blocked or failed), `new_reviews`, and `missing_from_current_snapshot`. A PR absent from the newer snapshot is reported as unknown, **not** closed. Out-of-order snapshots are flagged.
- `proposals[]`: `record_output` inputs for the stack status and the since-last-visit diff, with deterministic UUID v4 ids (same input → same id; changed evidence → new id), bounded and redacted text. Validated in tests against the ledger's own schema helpers.

## Snapshot builder (`scripts/hq-agents/snapshot-github.mjs`)

```sh
THREADFLO_HQ_AGENT_SNAPSHOT=1 node scripts/hq-agents/snapshot-github.mjs --repo owner/name [--limit 40] [--out snapshot.json]
```

- Refuses (exit 2) unless `THREADFLO_HQ_AGENT_SNAPSHOT` is exactly `1`. Tested with a fake `gh` on `PATH` that is never reached.
- Every call is `gh api --method GET repos/<owner>/<repo>/…`. Paths are checked against a REST allow pattern; GraphQL, `gh pr` and any non-`repos/` path are refused.
- Calls: repository, branches (≤ 500), the most recently updated pulls (≤ 100), each PR's reviews, the head's check runs, annotations of failed runs, `compare/<base>...<head>` for ahead/behind, and `compare/<candidate>...<head>` to test containment against the default branch, merged PR heads and open PR heads (bounded by a call budget). A failed call leaves that field `null` and adds a `collectionNotes` entry; it is never read as zero.
- Writes only to stdout or a new local file (`--out` refuses to overwrite).
- Tests use recorded synthetic responses; the builder was **not** run against the real repository.

## What it never does

Merge, close, reopen or retarget PRs; push, rebase or delete branches; rerun or cancel checks; comment, review or approve; write to HQ, the Brain or merchant records.

## Activation

Off. No route, schedule or UI. Real use needs founder approval of the repository and token scope used for the read-only snapshot, where snapshots are kept, and which HQ session and component may record proposals through the existing propose-only `record_output` path.

## Limitations and what was not verified

- Billing-blocked detection reads provider annotation text. A check that prints that wording in a failure annotation would be classified as blocked; it is still reported as a finding, never as passing.
- Stacks are inferred from `base.ref` = another open PR's `head.ref`. Cross-fork PRs with clashing branch names may link wrongly.
- Containment uses compare status (`behind`/`identical`), which is ancestry, not patch equivalence: a squash-merged or cherry-picked consolidation shows as `closed_not_contained`.
- Review count includes every submitted review state (approved, commented, changes requested).
- Not checked against Brain decisions (Brain unreachable).

## Reproduce

```sh
npm run test:agents:stack-librarian
node --import tsx scripts/hq-agents/analyze.ts stack-librarian fixtures/agents/stack-librarian/current.json fixtures/agents/stack-librarian/previous.json
node scripts/ci/fast-checks.mjs stack-librarian
```
