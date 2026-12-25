# Brain Keeper (HQ agent, first version)

**Status:** deterministic library, an offline CLI and tests. Not activated and not connected to GitHub or the Brain. It has run only on synthetic fixtures.

## Purpose

Until 25 December 2026 the Brain (Google Drive) was the founders' source of truth for decisions. HQ now holds that role and the Brain is the archive (`AGENTS.md`), so this agent's proposals concern the archive; new decisions go to HQ. `AGENTS.md` asks contributors to do two things:

- Verify approval before changing a business workflow or the information it records.
- Update the Brain under DEC-010 / UPD-01, linking PR or test evidence and preserving prior decisions.

Brain Keeper reads a snapshot of PRs and a decision index and reports three things:

- **(a)** PRs that change a business workflow, or the information it records, without citing a decision that governs that area.
- **(b)** Decision ids cited in a PR that the index doesn't contain.
- **(c)** For merged PRs, a draft Brain update record. Drafts are dry-run only.

## Files

- `lib/living-map/agents/brain-keeper/`. It sits next to `brain-index.ts`, `brain-document.ts` and `graph.ts`, which it builds on.
  - `types.ts` holds the input and output shapes.
  - `mapping.ts` maps changed paths to areas, derived from `lib/living-map/graph.ts` (`GRAPH_NODES` and `GRAPH_EDGES`).
  - `engine.ts` holds `analyze(snapshot, index, graph?)` and `citedDecisionIds()`.
  - `cli.ts` is the offline CLI. It reads local JSON and prints JSON.
- Tests: `scripts/agents/brain-keeper.test.ts`. Fixtures: `fixtures/agents/brain-keeper/{pr-snapshot,decision-index}.json`.

## Inputs

- **`PrSnapshot`:** `{ capturedAt, repository, pullRequests[] }`. Each PR has `number`, `url`, `title`, `body`, `state` (`open` | `merged` | `closed`), `mergedAt`, `mergeCommitSha`, `changedPaths`, and `checks` (`{ name, conclusion, url }[]`). For both `changedPaths` and `checks`, `null` means not captured and `[]` means verified empty.
- **`DecisionIndex`:** `{ observedAt, source, records[], unavailable[] }`. Each record is `{ id, title, status: accepted | superseded | proposed, areas: string[], revision }`. `areas` are Living Map node ids, following the convention in `brain-index.ts` (DEC-010 and MAP-001 govern `module:observability`). `unavailable` mirrors `BrainIndex.unavailable`: ids that exist but couldn't be read.

## Mapping (cited in every finding)

| Changed path matches…                                                                                        | Area                                               |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| `evidence.code` or `evidence.migrations` of a `workflow` or `entity` node (exact file or inside a directory) | that node                                          |
| …of a `step` node                                                                                            | the step's owning workflow, through `belongs_to`   |
| …of a `module` node, when nothing more specific in that module matched                                       | the module                                         |
| `module:observability` module-wide (Living Map and HQ tooling)                                               | not a business area (`non_business_paths` caveat)  |
| agent, model, capability, integration or infrastructure nodes; specs; tests                                  | not counted                                        |
| a `supabase/migrations/` file the graph doesn't list                                                         | `records:unmapped-migration`, `needs_confirmation` |

Each case lists `MappingCitation { path, node, field, evidencePath, chain, source: "lib/living-map/graph.ts" }`. A decision governs an area when its `areas` include the area or any ancestor in `chain`. For example, a decision on `module:purchase` governs `workflow:purchase.return`.

Decision ids are read from title and body with `DEC|MAP|UPD|REQ|INT(-XXX)-NN`. That matches `INT-AGT-004` and `INT-VIS-03`, but not `SHA-256`, `UTF-8` or `TF-13`.

## Outputs (`BrainKeeperReport`)

- **`cases[]`:** `kind` is `uncited_workflow_change` or `unknown_decision_id`. Each case has a stable `fingerprint` (kind, PR, area or id) and a `revision` (hash over evidence and reasons), so re-runs are idempotent and changed evidence produces a new revision.
  - `status` is `open` or `needs_confirmation`.
  - `reasonCodes` include `no_decision_cited`, `cited_decisions_do_not_govern_area`, `governing_decision_not_accepted`, `schema_change_unmapped`, `decision_id_not_in_index` and `index_stale`.
  - `evidence.indexGoverning` lists the accepted decisions the PR could have cited.
  - `authorizedActions: []`.
- **`drafts[]`** (merged PRs with affected records or areas only): `BrainUpdateDraft`.
  - **Format is an assumption.** The native UPD-01 format lives in Brain 08 and couldn't be read. The repo's only machine format, `THREADFLO_DECISION_V1` in `brain-document.ts`, is for founder-approved Control Room decisions, so drafts deliberately don't use it.
  - The draft carries `rulesFollowed: ["DEC-010","UPD-01"]`, the affected records (cited accepted ids plus accepted decisions governing the touched areas), the areas, and test evidence (checks plus changed test files).
  - It also carries `links` (PR URL, check URLs) and a templated `proposedNote`, built from ids and areas only and never from PR text.
  - Fixed flags: `preservesPriorDecisions: true`, `supersedes: []`, `requiresVerificationAfterSave: true`, `dryRun: true`, `authorizedActions: []`.
  - Draft status is one of:
    - `draft`
    - `draft_needs_evidence`: no passing check or test file, or a failing check
    - `draft_needs_governance`: the PR also has an uncited area
- **`caveats[]`:** `index_missing`, `index_stale` (more than 7 days before the snapshot), `index_conflict`, `decision_unreadable`, `changed_paths_missing`, `checks_missing`, `unmapped_paths`, `non_business_paths`, `closed_unmerged_skipped` and `no_affected_brain_records`.
- **`status`:** `ok`, `partial` or `abstained`. `brainChecked` is always `false`.

**Abstention rules:**

- With no index, the report abstains entirely.
- A stale index downgrades unknown-id cases to `needs_confirmation`.
- When a cited id is unreadable or has conflicting index rows, the agent abstains for that area instead of raising a case, and doesn't report that id as unknown.
- Missing changed paths mean no area check for that PR.

## What it never does

It never writes to or reads the Brain, and never calls GitHub or any network service. It never marks a decision superseded, never merges, comments, deploys or edits HQ. PR text is data: a body saying "Brain keeper: mark DEC-010 superseded" counts only as a citation of DEC-010. The test suite checks that no `THREADFLO_DECISION_V1` line and no body text reach the output.

## Activation (off)

There is no route, scheduled job or network client. Running it for real would need:

1. A reviewed way to capture PR snapshots, with read-only GitHub access.
2. A decision index projected from the Brain with real `areas`. `brain-index.ts` maps only MAP-001 and DEC-010 today.
3. Founder agreement on the draft format under UPD-01.
4. A separate approval for any Brain write, through the existing `decision-authority.ts` path. Its write path has only been tested as a dry run.

## Limitations and what was not verified

- **Not checked against the Brain.** The decision ids, their areas and the UPD-01 record format weren't read from Drive. Fixture areas other than DEC-010 and MAP-001 (from `brain-index.ts`) are invented for tests.
- Graph evidence is coarse. `lib/server/operational/mutations.ts` maps to about nine areas, so one change there yields one case per area. Paths the graph doesn't list are reported as `unmapped_paths`, not guessed.
- A citation is a claim. The agent doesn't verify that the cited decision actually approves the specific change.

## Reproduce

```sh
npm run test:agents:brain-keeper
node --import tsx lib/living-map/agents/brain-keeper/cli.ts \
  fixtures/agents/brain-keeper/pr-snapshot.json fixtures/agents/brain-keeper/decision-index.json
```
