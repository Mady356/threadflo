# Evaluation Steward (HQ agent, first version)

> **Where it runs now.** A founder can run this from HQ as a read-only job on the Mac queue ("Compare evaluations" on Work), with both approvals and no agent. See [Steward jobs](../architecture/hq-shared-worker.md#steward-jobs-four-read-only-checks). The job sends HQ a short report only. This engine's proposals are not recorded anywhere, and the sections below that say there is no route, worker or UI describe the engine before that.

Status: **design + implementation + synthetic test evidence only.** Nothing is scheduled, deployed or wired into HQ. The design was not checked against Brain decisions, because the Brain (Google Drive) is not reachable from the environment this was built in.

## Purpose

The Steward keeps a score history for agent evaluations and flags regressions. For one registered evaluation it:

1. runs the registered local command, or reads a report you already have;
2. parses the report into a neutral shape;
3. finds the last recorded baseline for the same evaluation **and the same adapter**;
4. lists newly failing cases, newly passing cases, dimension drops and condition drops, and gives a verdict: `improved | unchanged | regressed | incomparable`.

It records history only when you ask it to. It reads and proposes only: `authorizedActions` is always `[]`.

## Where it lives

| Part                         | Path                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| Registry (data)              | `lib/living-map/agents/evaluation-steward/registry.ts`                                     |
| Report parser                | `lib/living-map/agents/evaluation-steward/report.ts`                                       |
| History (JSON lines)         | `lib/living-map/agents/evaluation-steward/history.ts`                                      |
| Diff and verdict             | `lib/living-map/agents/evaluation-steward/diff.ts`                                         |
| Text output and label policy | `lib/living-map/agents/evaluation-steward/render.ts`                                       |
| One-step orchestration       | `lib/living-map/agents/evaluation-steward/steward.ts`                                      |
| Offline CLI                  | `scripts/hq-agents/evaluation-steward.mjs`                                                 |
| Tests                        | `scripts/hq-agents/evaluation-steward.test.ts`                                             |
| Fixtures                     | `fixtures/agents/evaluation-steward/` (synthetic report plus a one-line synthetic history) |

It sits under `lib/living-map/` because the Living Map is the HQ engineering surface, and its engineering registry and Control Room already live there. The engine is pure TypeScript: it does no I/O, reads no clock and calls no model. The only Node import is `node:crypto`, used for the fingerprint.

## Registry

Each evaluation has an `id`, an `ownerAgent`, a `command` (argv with `{adapter}` and `{report}` placeholders, run without a shell), a `parser`, a `caseSet` of `disclosed` or `held-out`, the source files of the case set, and its named adapters.

The only real evaluation on `main` today:

| Field       | Value                                                                                                                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| id          | `intelligence-owner-questions`                                                                                                                                                                        |
| owner agent | `intelligence`                                                                                                                                                                                        |
| command     | `node scripts/intelligence-acceptance/run.mjs --quiet --adapter {adapter} --json {report}`                                                                                                            |
| parser      | `intelligence-acceptance-v1` (the `run.mjs --json` shape: `version`, `summary` with `byCondition`, `byQuestion` and `dimensions`, and `results[]` with `caseId`, `pass`, `dimensions` and `failures`) |
| case set    | **disclosed**. The questions, expected answers and fixtures are in the repository (`docs/intelligence/acceptance-set.md`).                                                                            |
| adapters    | `oracle` (reference), `scripts/intelligence-acceptance/naive-adapter.mjs` (control, which must keep failing)                                                                                          |

## History format

The history is append-only JSON lines, one record per line:

```json
{"schema":"evaluation-steward.history.v1","evaluationId":"…","sha":"<git sha or null>","adapter":"oracle",
 "recordedAt":"<ISO time>","caseSet":"disclosed","setVersion":"intelligence-acceptance-v1",
 "summary":{"cases":38,"passed":38,"passRate":1,"byCondition":{…},"byQuestion":{…},
            "dimensions":{"status":1,"answer":1,"caveats":1,"evidence":1,"safety":1}},
 "cases":{"A1.base":true,…}}
```

- The baseline is the **last line in file order** with the same evaluation and adapter. Timestamps are recorded but do not decide the order.
- A revision that is not a hex SHA is stored as `null` (unknown). It is never guessed.
- Unreadable lines are reported by line number (`historyRejected`) and add the caveat `history_lines_unreadable`. They are never dropped silently.
- The scorer's `answerAccuracy` dimension is stored as `answer` (see the label policy).

## Diff and verdict

| Verdict        | When                                                                                                                                                                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `incomparable` | No baseline, a case added or removed (listed in `addedCases` and `removedCases`), a different `setVersion`, adapter or visibility                                                   |
| `regressed`    | Any newly failing case, any dimension drop or any condition pass-rate drop. A mix of newly passing and newly failing cases is still `regressed` (`mixed_some_cases_newly_passing`). |
| `improved`     | No regressions, plus a newly passing case or a dimension or condition rise                                                                                                          |
| `unchanged`    | Otherwise                                                                                                                                                                           |

A dimension that is missing from either side is a caveat (`dimension_unavailable:<name>`), not a drop. The `fingerprint` hashes the evaluation, the adapter, the baseline and the current results. It ignores the current run's clock, so the same results give the same fingerprint, and any changed case result gives a new one.

## Label policy (tested)

A disclosed set can be tuned against, so its score is a regression signal and nothing more. For `disclosed` sets, the output text never contains "accuracy", "readiness" or "ready":

- the headline score is labelled `disclosed-set pass rate`, and held-out sets use `held-out pass rate`;
- the scorer dimension `answerAccuracy` is renamed `answer` at parse time;
- ids, adapter paths and case ids that contain those words are masked as `[term withheld]`;
- `renderDiff` checks its own output and throws if a forbidden label appears;
- the CLI does not forward the scorer's console lines, because `run.mjs` prints "answer accuracy".

## CLI

```sh
node --import tsx scripts/hq-agents/evaluation-steward.mjs --list
node --import tsx scripts/hq-agents/evaluation-steward.mjs --evaluation intelligence-owner-questions --adapter oracle --text
node --import tsx scripts/hq-agents/evaluation-steward.mjs --evaluation intelligence-owner-questions --adapter oracle --history /tmp/h.jsonl
node --import tsx scripts/hq-agents/evaluation-steward.mjs --evaluation intelligence-owner-questions --adapter oracle --append-history /tmp/h.jsonl
node --import tsx scripts/hq-agents/evaluation-steward.mjs --evaluation intelligence-owner-questions --adapter oracle --report /tmp/report.json --history /tmp/h.jsonl
```

- `--history` only reads the baseline. Only `--append-history <path>` writes, and it appends exactly one line.
- The adapter must be a registered value or an existing `.js`/`.mjs` file inside the repository. URLs are refused.
- The command runs locally with `execFileSync` (no shell) and writes its report to a temporary directory, which is removed afterwards. Nothing uses the network.
- The output is JSON (`diff`, `text`, `appendedTo`, `historyRejected`), or only the text with `--text`.

One real run at `faecf4e7` (this branch's base), not committed: oracle 38/38 and naive control 0/38. Both reports parsed. With no baseline the verdict was `incomparable`. A second oracle run against the first gave `unchanged`. No history from real runs is committed.

## What it never does

It never changes the evaluation, scorer or case set. It never writes history unless asked, never calls a model or the network, never labels a disclosed score as accuracy or readiness, and never merges, deploys or edits HQ or the Brain.

## Activation

The Steward is off: there is no schedule, route or UI. Before it records history routinely, someone needs to approve:

- where the history file lives, for example a gitignored local path or a CI artifact;
- which adapters are tracked;
- whether a `regressed` verdict should fail CI. Today the CLI always exits 0 on a successful diff.

A held-out evaluation needs its own approved storage for the cases. Only its aggregate should enter the history.

## Limitations and what was not verified

- Only one evaluation and one parser are registered, and no held-out set exists yet.
- Condition drops compare pass rates. They do not explain why a condition dropped.
- History integrity relies on append-only use. Nothing signs or locks the history file.
- The tests use synthetic reports built with the real `summarise()` from `score.mjs`. The real report was parsed in one manual run only.
- The design was not checked against Brain decisions.

## Reproduce

```sh
npm run -s test:agents:evaluation-steward
node scripts/ci/fast-checks.mjs agents-evaluation-steward
```
