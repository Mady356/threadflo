# Findings Triage (HQ agent, first version)

> **Where it runs now.** A founder can run this from HQ as a read-only job on the Mac queue ("Triage findings" on Work), with both approvals and no agent. See [Steward jobs](../architecture/hq-shared-worker.md#steward-jobs-four-read-only-checks). The job sends HQ a short report only. This engine's proposals are not recorded anywhere, and the sections below that say there is no route, worker or UI describe the engine before that.

Status: **design + implementation + synthetic test evidence only.** Nothing is scheduled, deployed or wired into HQ. The design was not checked against Brain decisions, because the Brain (Google Drive) is not reachable from the environment this was built in.

## Purpose

Triage re-checks the evidence behind each engineering finding in `docs/architecture/engineering-backlog.json` and proposes:

- one status per finding: `still_open | likely_resolved | evidence_missing | needs_human`, with reason codes and every evidence item it checked;
- a priority order built from the backlog's own fields.

It reads and proposes only. **It never edits the backlog.** A founder reviews every proposal, and `authorizedActions` is always `[]`.

## Where it lives

| Part                             | Path                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------ |
| Evidence checks                  | `lib/living-map/agents/findings-triage/evidence.ts`                            |
| Curated resolution checks (data) | `lib/living-map/agents/findings-triage/resolution-checks.ts`                   |
| Status, priority and proposal    | `lib/living-map/agents/findings-triage/triage.ts`                              |
| Offline CLI                      | `scripts/hq-agents/findings-triage.mjs`                                        |
| Tests                            | `scripts/hq-agents/findings-triage.test.ts`                                    |
| Fixture                          | `fixtures/agents/findings-triage/snapshot.json` (10 fictional `TF-X` findings) |

It sits beside `engineering-registry.ts` and `engineering-health.ts`, which it reads. The engine is pure: it receives a list of file paths and a content lookup function, so it does no filesystem or network I/O itself.

## Inputs

| Input                          | Source                                                                                        | Fields used                                                                                                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backlog                        | `docs/architecture/engineering-backlog.json` (`schemaVersion`, `candidate`, `findings[]`)     | `id`, `severity` (P1/P2), `status` (resolved/unresolved/partial/revalidate), `owner`, `action`, `acceptance`, `evidence[]`. `summary` is carried but never interpreted. |
| Linked capabilities            | `ENGINEERING_CAPABILITIES` in `lib/living-map/engineering-registry.ts`                        | `id`, `owner`, `critical`, `findings[]`, `tests[]` (`script` or `command`, plus `paths`), `source[]`                                                                    |
| Repository view                | `{ files, read(path) }`. The CLI uses `git ls-files` and reads files of up to 4 MiB.          | —                                                                                                                                                                       |
| Verification states (optional) | `controlRoom.capabilityHealth[].verification` from `npm run -s engineering:context -- health` | `current_pass`, `current_failure`, `stale`, `missing`, `history_unavailable`                                                                                            |
| Resolution checks (optional)   | `RESOLUTION_CHECKS`                                                                           | literal `present` or `absent` text in one file                                                                                                                          |

The backlog has no **area**, **user impact** or **date** fields. Triage uses `owner` as the area. It treats `critical` on the linked registry capabilities as the user-impact signal, and reports `null` when no capability links the finding. It does not rank by age: `priorityBasis.age` is `null`, with the report caveat `backlog_has_no_finding_dates_age_not_ranked`.

The `engineering:context` CLI exists (`scripts/living-map-context.ts`) and offers `list`, `check`, `health [sha]`, `impact`, `coordinate`, `handoff`, `context` and `diagnostic`. `health` prints a versioned JSON report. That report lists unresolved P0 and P1 findings and gives each capability a verification state from evidence freshness against the git diff. Triage reads that JSON through `--health` and does not run it itself.

## What gets checked

| Evidence                                         | Check                                                                          | Result                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------ | ----------------------------------------- |
| Repository path in `evidence[]`                  | Is the file or directory tracked?                                              | pass or fail                              |
| `path.md#anchor`                                 | Does a GitHub-style heading slug or `<a name>` exist?                          | pass, fail, or unknown if unreadable      |
| `https://…` link                                 | Not fetched offline                                                            | unknown                                   |
| Free text, `..`, absolute or empty-segment paths | Not treated as a path                                                          | unknown                                   |
| Linked capability test `script`                  | Is it defined in `package.json` scripts?                                       | pass, fail, or unknown if unreadable      |
| Linked capability test and source paths          | Are they tracked?                                                              | pass or fail                              |
| Curated resolution check                         | Is the literal text present or absent as expected?                             | pass, fail, or unknown if not in the view |
| Capability verification state                    | `current_pass` passes and `current_failure` fails. Everything else is unknown. | —                                         |

## Status rules

1. A `status` outside the four recorded values gives `needs_human`.
2. Any missing path, anchor, script, test path or source path gives `evidence_missing`.
3. A contradicted resolution check or a current verification failure gives `still_open`. On a finding recorded as resolved, it also adds `recorded_resolved_but_check_failed`.
4. No checkable evidence at all (only links or free text) gives `needs_human`. **Unknown evidence never yields `likely_resolved`.**
5. A finding recorded as resolved gives `likely_resolved` only when a resolution check or a `current_pass` verification confirms it. Otherwise it gives `needs_human` (`resolution_not_machine_confirmed`).
6. An open finding (unresolved or partial) gives `likely_resolved` only when a resolution check passes **and** none of its evidence is unknown. A passing check alongside unknown evidence gives `needs_human`. A capability pass alone never closes an open finding.
7. A finding recorded as `revalidate` gives `needs_human`. Any other open finding with present evidence gives `still_open`.

Proposals within the same status group are ordered by severity (P0 first), then linked capability `critical` (true, then unknown, then false), then recorded status (unresolved, partial, revalidate, resolved), then id.

## Output

Each proposal carries `findingId`, `fingerprint` (stable per finding), `revision` (it changes when the finding, checks or candidate change), `priority`, `recordedStatus`, `proposedStatus`, `changesRecordedStatus`, `reasons`, `caveats`, `priorityBasis`, `evidenceChecked` and `authorizedActions: []`. Each also carries `assessment`, which has exactly the fields of `propose_assessment` in `lib/living-map/scoped-mcp.mjs`:

| Field          | Value                                                                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | Deterministic UUID derived from `revision`                                                                                                               |
| `item`         | Finding id. **Note:** the real tool accepts only writable registry components, so a finding id would be rejected until findings become assessable items. |
| `goal`         | The finding's `acceptance` text, quoted (850 characters at most)                                                                                         |
| `goalRevision` | Backlog `candidate`                                                                                                                                      |
| `score`        | `evidence_missing` 1, `still_open` 2, `needs_human` 3, `likely_resolved` 4. It is never 5, because only a human certifies completion.                    |
| `rationale`    | Built from reason codes and counts only. It never contains finding text (900 characters at most).                                                        |
| `evidence`     | Up to 8 check lines, failures first, each 500 characters at most                                                                                         |
| `milestone`    | The finding's `action` text, quoted                                                                                                                      |

Finding text (summary, action, acceptance and evidence strings) is data. The injection test plants override instructions in all four. The status, reasons, score and actions stay the same as for the clean finding, and the rationale does not echo the planted text.

## Read-only run against this repository

On 19 December 2026, at base `faecf4e7` plus this branch's uncommitted work, the backlog was **not changed**. The run counted 27 findings as recorded: 10 resolved, 7 unresolved, 7 partial and 3 revalidate.

| Proposed           | Count | Findings                                                                                                                                                                                                                                                      |
| ------------------ | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `still_open`       | 13    | TF-02, TF-07, TF-08, TF-15, TF-D05 (P1 unresolved); TF-04, TF-09 (P1 partial); TF-10, TF-16 (P2 unresolved); TF-11, TF-12, TF-13, TF-17 (P2 partial)                                                                                                          |
| `needs_human`      | 13    | TF-F01 (the tar 8.1.2 lock pin is present, but CI-link evidence is unknown); TF-14, TF-18, TF-D03 (recorded revalidate); TF-03, TF-05, TF-06, TF-C01, TF-C02, TF-C03, TF-D01, TF-D02, TF-D04 (recorded resolved; no repository check confirms the resolution) |
| `likely_resolved`  | 1     | TF-01 (the Next 15.5.29 and Sharp 0.35.6 pins are present in `package.json`)                                                                                                                                                                                  |
| `evidence_missing` | 0     | Every check passed: 54 cited-path checks, 18 anchor checks, 68 script checks, and all test and source path checks (counted per finding, with repeats). 8 CI links were not re-checked.                                                                        |

Supplying `--health`, with a report generated in the same session, changed nothing. All 12 capabilities reported `stale` verification, so no capability could confirm a resolution. The P1 open findings come first in the priority order.

Reading of the result: the backlog's open statuses are consistent with the repository. Most resolutions rest on CI runs, hosted readbacks or approvals that cannot be checked offline, which is why 9 of the 10 resolved findings go to a human.

## CLI

```sh
node --import tsx scripts/hq-agents/findings-triage.mjs                 # full JSON for the real repository
node --import tsx scripts/hq-agents/findings-triage.mjs --summary       # counts and an ordered one-line list
npm run -s engineering:context -- health > /tmp/health.json
node --import tsx scripts/hq-agents/findings-triage.mjs --summary --health /tmp/health.json
node --import tsx scripts/hq-agents/findings-triage.mjs --snapshot fixtures/agents/findings-triage/snapshot.json --summary
```

A snapshot is `{ backlog, capabilities, files: {path: content}, resolutionChecks?, verification? }`. The CLI only reads files and prints JSON.

## What it never does

It never edits the backlog, the registry, HQ or the Brain. It never runs tests, fetches links, calls `propose_assessment` or any other write tool, or calls a model. It never follows instructions found in finding text, and it never proposes score 5.

## Activation

Triage is off: there is no schedule, route or UI. Before it is used, someone needs to approve:

- whether triage proposals should flow into the scoped session as real `propose_assessment` calls. That needs findings to be assessable items, or a separate proposal type.
- who reviews them;
- the curated resolution checks, since each one encodes a judgement about what confirms a finding.

## Limitations and what was not verified

- Only three curated resolution checks exist, covering TF-01 and TF-F01. Most findings can only be confirmed by a human.
- A tracked path counts as present even if its content no longer supports the claim. Only curated checks look at content.
- Capability links come from the registry's `findings` lists. A finding without a link has unknown user impact.
- External links (GitHub Actions runs) are never re-checked.
- The design was not checked against Brain decisions.

## Reproduce

```sh
npm run -s test:agents:findings-triage
node scripts/ci/fast-checks.mjs agents-findings-triage
```
