# Release Steward (HQ agent, first version)

**Status: design and implementation with synthetic test evidence. Not activated, not deployed, never run against live data.**

The Release Steward tells the founders, per environment, what is deployed, how far `main` is ahead, which migrations are missing, and whether any code is running ahead of its schema. It also lists the evidence each open release gate still needs. It reads one local JSON snapshot and returns findings plus `record_output` proposals. It never acts.

The design was **not checked against Brain decisions**: the Threadflo Brain (Google Drive) was not reachable from the build environment. Gate evidence rules follow the repository's release packet: `docs/release/PRODUCTION_ROLLOUT_PLAN.md`, `docs/release/WRITER_INVENTORY_AND_PAUSE.md` and `docs/release/preflight-readonly.sql`.

## Code

| Path                                               | Role                                                                  |
| -------------------------------------------------- | --------------------------------------------------------------------- |
| `lib/living-map/agents/release-steward/steward.ts` | `analyzeRelease(snapshot, options)`: pure, no I/O, no model calls     |
| `lib/living-map/agents/release-steward/gates.ts`   | Evidence each gate kind needs                                         |
| `lib/living-map/agents/release-steward/types.ts`   | Snapshot and report types                                             |
| `lib/living-map/agents/shared/ledger-records.ts`   | Shared `record_output` proposal builder, deterministic ids, redaction |
| `scripts/hq-agents/analyze.ts`                     | Offline CLI: reads a local snapshot file, prints JSON                 |
| `fixtures/agents/release-steward/snapshot.json`    | Synthetic fixture (made-up SHAs and ids)                              |

The agents live under `lib/living-map/` because that directory is the Control Room's home (shared knowledge ledger, scoped MCP tools, engineering registry).

## Input: snapshot shape (`schemaVersion: 1`)

| Field            | Meaning                                                                                                                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capturedAt`     | ISO time of the snapshot. Freshness is judged against it.                                                                                                                                           |
| `repository`     | Optional `owner/name`, used only to build an https compare link.                                                                                                                                    |
| `main.sha`       | Current `main` commit.                                                                                                                                                                              |
| `branches[]`     | `{ name, sha }` of branches of interest (informational).                                                                                                                                            |
| `comparisons[]`  | GitHub compare results `{ base, head, status, aheadBy, behindBy }` (`head` relative to `base`). Used for "is main ahead of the deployed commit". Either direction is accepted.                      |
| `migrations[]`   | `{ sha, files }`: the file names under `supabase/migrations` at that commit. A version is the leading digits before the first `_` (`001`, `20261213100000`). Other files are ignored with a caveat. |
| `environments[]` | `{ name, kind: production \| staging \| preview, appliedMigrations }`. `appliedMigrations` is `{ versions, observedAt, source }` or **`null` when unknown**.                                        |
| `deployments[]`  | `{ id, project, environment, sha \| null, state, createdAt, branch?, current?, url? }`. `current: true` marks a deployment observed serving the alias. Previews are grouped per branch.             |
| `gates[]`        | `{ id, kind, title, status: open \| satisfied \| waived, evidence?: [{ kind, reference, observedAt? }] }`.                                                                                          |

## Output

`ReleaseStewardReport`:

- `ledger[]`, one entry per (environment, project[, preview branch]):
  - `deployedSha` and how the deployment was chosen: `marked_current`, or `latest_ready` (with a caveat that an alias or rollback could differ).
  - `main.relation`: `main_ahead`, `identical`, `deployed_ahead`, `diverged` or `unknown`, with commit counts.
  - `pendingFromMain`: migrations in `main` that are not applied. When applied migrations are unknown this is `{ status: "unverified", count: null }`, never 0.
  - `codeAheadOfSchema`: the **deployed** commit's migrations minus the applied ones. `hazard` means live code needs schema the environment lacks.
  - `promotionOfMain`: whether promoting `main` here would need migrations first.
  - `appliedNotInRepo`: applied versions with no file in `main` (history drift to explain).
  - `status`: `hazard`, `attention`, `unverified` or `clear`. A stale schema observation (default older than 24 h, the release runner's baseline limit) never reads as `clear`.
  - `reasonCodes`, `evidence` (deployment id, observation time), `caveats`, `caseKey`, `revision`, `authorizedActions: []`.
- `checklist[]`: each recorded gate with the evidence it needs, which pieces are present (time-bounded where the release packet requires it), and a status: `evidence_missing`, `evidence_present_awaiting_founder`, `recorded_satisfied`, `waived_by_record`, `conflict_recorded_without_evidence` or `unknown_gate_kind`. The steward also adds a derived `schema_before_promotion` item for any production entry whose `main` needs migrations first (or whose pending count is unverified).
- `proposals[]`: `record_output` command inputs (`{ id, component, title, summary, source }` plus `key = id`), one per ledger entry and one for the checklist. The ids are UUID v4 derived from `caseKey@revision`, so re-running is idempotent and changed evidence gets a new id. Title ≤ 100, summary ≤ 900, https-only source, no control characters, private paths and token-like strings redacted. A test runs them through the ledger's own validators (`scoped-session-schema.ts`, `graph.ts getNode`, `profiles.mjs containsPrivateMaterial`).
- `never[]`, `caveats[]`, `authorizedActions: []`.

The default component is `infra:threadflo`; pass `{ component }` to target another registered, session-writable node.

## What it never does

Deploy or promote; apply, repair or revert migrations; change `vercel.json` or environment variables; mark a gate satisfied; write to HQ, the Brain or merchant records; call any network service. Text from sources (project names, deployment states, gate titles, observation sources) is data: shortened, stripped of control characters, redacted, and never used to set a status (see the injection test).

## Activation

Off. There is no route, worker, schedule or UI. Using it for real needs founder approval of: who produces the snapshot (operator read-only output for applied migrations, Vercel deployment metadata), which HQ session and component may record its proposals, and whether gate records come from HQ decisions. Recording a proposal goes through the existing propose-only `record_output` path inside a founder-authorized session.

## Limitations and what was not verified

- Not run against the real repository, Vercel or Supabase. All evidence is synthetic.
- "Applied" means what the supplied history says. The historical production analysis found effects present without history rows (001–089). Such a target shows them as pending; the operator's catalog analysis (`scripts/release/target-migration-analysis.ts`) remains the authority.
- One schema observation per environment. Several projects deploying into one environment are assumed to share that database.
- Ahead/behind depends on supplied comparisons; without one the relation is `unknown`.
- Gate evidence is matched by kind and freshness only; the steward does not open or judge the referenced evidence.
- Not checked against Brain decisions (Brain unreachable).

## Reproduce

```sh
npm run test:agents:release-steward
node --import tsx scripts/hq-agents/analyze.ts release-steward fixtures/agents/release-steward/snapshot.json
node scripts/ci/fast-checks.mjs release-steward
```
