# HQ jobs in the cloud

Founders' decision, 24 December 2026: a job may be built by Claude in a cloud session, so work goes on while both Macs are closed, and the app and its tests can really run. A Mac stays the default.

**Not tried for real yet.** The tests play Claude and GitHub. Starting a session through a task's own address is a preview of Anthropic's and may change.

## Asking for it

- **Slack:** `@Threadflo HQ cloud: <what to do>`, or "build it in the cloud" in the task or a reply before approval. "Run it on a Mac" takes it back.
- **HQ:** Work → a job draft → **Build it in the cloud, with Claude**.
- **A chat:** `hq_queue` with `where: "cloud"`, only when the founder asks.

Only jobs from a note. No Slack picture and no rounds.

## What happens

1. The job is queued with `runner: "cloud"` in its packet. No Mac may claim it.
2. HQ starts a session that only reads, and sends back a plan: what changes, every file, and how it will be checked.
3. A founder approves exactly that plan, as for any job. No Mac is asked: approving starts the build.
4. HQ starts a second session with the approved plan. It builds, runs the app and the tests, and opens a **draft** pull request.
5. HQ asks GitHub about that pull request. It must be a draft from this job's branch to `main`, at the commit the session named, and change only planned files. Otherwise HQ refuses and says why, up to eight times.
6. A founder reviews and merges it on GitHub. HQ does not merge cloud jobs, and no second agent reviewed the change. The message and the page say so.

## Setting it up

HQ → Connections → **Claude in the cloud** has the steps. In short: a cloud environment with limited network access plus `hq.threadflo.in`; one task in Claude with no connectors and only an API trigger; a GitHub key that can only read this repository; and three settings in Vercel (**Preview**, never Production): `THREADFLO_HQ_CLOUD_URL`, `THREADFLO_HQ_CLOUD_TOKEN`, `THREADFLO_MAP_GITHUB_TOKEN`. Until all three are there and look right, nobody can choose the cloud. There is no database migration.

The jobs run as the founder who made the task: with that Claude plan's limits and that GitHub account, for both founders' jobs.

## How it works

`lib/living-map/hq-cloud.ts` stands where a Mac's app stands. The cloud is one fixed row in `worker_devices` (`cloudDevice`): it is hidden from the Macs, and its secret was never kept, so nobody can sign in as it.

- **Starting.** `dispatchCloud` takes a due job under a new fence before it asks Claude, because Claude's address has no "only once". A start that failed, or may have failed, ends the job and says so. It is never repeated by itself. `kickCloud` runs it after any request that can make a job due, and when somebody looks at HQ.
- **The key.** Each start makes a new 256-bit key. HQ keeps its SHA-256 in the job's own `cloud_started` event. It works only while the job is held under that fence: not after a cancel, an answer, a new start, or the time limit (60 minutes to plan, 240 to build).
- **Answers.** `POST /api/internal/hq-cloud/report` takes `plan`, `progress`, `done` and `stopped` for that one job. It reads nothing from HQ. HQ builds the plan, every address and the receipt itself; the session only fills in words, file names and a number.
- **The rules for the session** are in [docs/hq-cloud/instructions.md](../hq-cloud/instructions.md) on `main`, so a change to them is reviewed. No cloud job may change that file, `AGENTS.md` or the answering script.
- **Files.** The list that keeps Macs' jobs away from money, stock, sign-in, access, the database, server code, packages and settings holds here too (`sensitiveReason`). Checks named `scripts/*-tests.ts` are allowed.

## What it cannot promise

- HQ cannot stop a session. After a cancel its answers count for nothing, but it may go on until a founder stops it in Claude, and it may still push its branch.
- The session has write access to the repository, as the founder's own Claude does. `main` has no branch protection. What HQ controls is what it accepts, not what a session could do.
- The session reads the repository's code and docs, and what HQ tells it about the item. It gets no HQ sign-in, no shop data and no connector.
- "Passed" is what Claude says. HQ checks the files, not the results.

## Tests

`scripts/hq-cloud-tests.ts` (`test:atlas`), `scripts/hq-cloud-db-tests.ts` and the end of `scripts/hq-slack-plans-db-tests.ts` (`test:hq-worker`).
