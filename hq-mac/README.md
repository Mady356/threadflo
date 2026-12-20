# Threadflo HQ for Mac 9.0.0

[Open Operations in the private Control Room](https://threadflo-hq.advikharlalka.chatgpt.site/#operations) or choose **HQ → Open Operations**. The Living Map still provides individual component plans, evidence, sessions and earlier results.

## Upgrade from an earlier version

1. Finish any active HQ jobs and choose **Pause new sessions** from the menu bar. Keep your existing checkout on its installed branch.
2. Unzip the download in Downloads. In Terminal, run the following command from your normal account. The installer builds the Mac executable locally, checks the engine, and attempts to restore the previous installation if startup fails. It requires macOS 14+, Node 22.13+ with TypeScript stripping, Git and Apple Command Line Tools. Use Git 2.38+ for branch assembly.

   ```bash
   cd "$HOME" && bash "$HOME/Downloads/Threadflo-HQ-9.0.0/install.sh"
   ```

3. Confirm the HQ menu shows HQ 9.0. Sign in again if prompted. Enable **Sync results and plan with HQ** if off. Enable **Continuous discovery** while pickup is paused. It is optional and initially off. The first scan does not start an agent. Look for Mac 9.0.0, the commit and scan time in Operations.
4. For a no-spend trial, inspect Opportunities and the Work queue. In Releases you can select a reviewed draft or local branch, queue it, then use **HQ → Review work queue…** and check the exact inputs. Only select trusted code. The local candidate action starts no agents.

## Start with a product goal

1. In [Loops](https://threadflo-hq.advikharlalka.chatgpt.site/#loops), request a scan and check the revision. You can also open a supported Living Map goal, enter your prompt and choose **Plan loop**. Planning does not start agents. Keep credentials and private details out of prompts. You can bring over a longer draft and shorten it to 600 characters before review.
2. Choose a goal and describe the change you want. For example, ask HQ to speed up finding liked products without changing stock, prices or order. Make sure the first check matches the job. The suggestions use local scan findings and words from your prompt. A new scan can change what is eligible. A previous verified local result for this goal may appear as optional background. It gives no permission to act.
3. **Execute** stops after one verified task. **Extend** can continue only to another listed independent check. Select the possible extensions you are willing to authorize. With no additional checks selected, follow-ups stay in the report. A separate reviewer evaluates each change against your original prompt. The reviewer must explain how a remaining gap in the measured result justifies the next check. A change of purpose, a new file or another revision needs a new plan. An unresolved product choice stops affected work. Other ideas and nonblocking questions can be saved while work continues.
4. **Edit limits** sets up to four tasks, 24 agent starts and eight hours. A single objective has a 45-minute limit. Each build and each review use one start. Up to two corrections per task can use the remaining allowance. Each correction requires another review. Subscription limits or charges may apply. There is no hard dollar or token cap. Some providers omit costs.
5. Choose **Review plan**, then **Save for Mac approval**. Check the exact goal, prompt, revision, files, checks, budget and output under **HQ → Approve loop…**. Only that Mac approval allows starts. Confirm within five minutes of opening the review. Keep the Mac awake and connected. An older runner cannot take a goal-linked proposal. Withdraw a pending older build proposal and recreate it after you upgrade.
6. Follow the activity in Loops. **Stop loop, batch or objective** interrupts locally. A web stop cancels future checkpoints, but an action already underway can finish. A restart does not resume spending. If interrupted, inspect the latest objective report and reconcile local results before creating another proposal. The Mac can alert you on completion or interruption.
7. Check the report for independent comparisons, corrections, reasons for continuing, remaining questions and proposed next prompts. Reusing a suggestion opens a draft. A completed prompt does not change a product rating, approve a release or prove that the workflow is ready for merchants. Find local results under **HQ → Open release candidates**, in the candidate folder named with the loop ID. Check candidate.patch against manifest.json. If an acknowledgement is lost, inspect promotion.json, Git and Docker before retrying.

### Discovery and boundaries

Only supported library performance checks and self-contained numeric array benchmarks can run. Authentication, payment paths, migrations, API routes and investigation-only findings are excluded. One reviewed change can touch one approved file. Independent tasks start on the same approved revision and are checked together at the end. Same-file improvements beyond corrections stay as suggestions. The runner checks for blocked work, a changed checkout, dependencies, missing verification and PR overlap before continuing. Review the actual diff before release. GitHub title and description matching and cached branch comparisons cannot catch every conflict.

Use a trusted checkout free of secrets and merchant records. Builders and reviewers can inspect the committed checkout. The exact prompt, goal, approved checks and any selected prior result are shared with those agents. Saved prompts and private notes are not automatically added. To recheck existing reviewed drafts with no new agent starts choose **Replay drafts**, select up to four disjoint drafts and use the same approval flow.

### Opt-in local promotion

Save a patch is the default. Merge combines independently reviewed changes after replay into a single commit on a new local hq/prepilot/<loop-id> branch. HQ never moves the current branch, pushes a ref, merges a GitHub PR, applies a migration or deploys to a shared environment. Before any pilot, independently verify application acceptance, permissions, data isolation, migrations and rollback.

Preview adds a local Docker build, type check and HTTP smoke check before publishing that local branch. Use a trusted, clean, secret-free Next.js checkout with a package-lock.json. Review committed files and package sources first. Use the local Docker context and local builder, without a remote build service. From that checkout run once per revision:

```bash
bash "$HOME/Downloads/Threadflo-HQ-9.0.0/prepare-preview.sh"
```

The image preparation downloads Node and dependencies. It can use substantial disk and network resources. The preview uses the approved image ID, committed source plus the reviewed files, an internal Docker network and a loopback port. No host mounts or runtime credentials are supplied. It runs npm dependencies and project build code inside the container. Online build requirements, missing settings, or local Docker networking can block the preview. No live database is configured. Inspect the reported local URL only on this Mac. A healthy result leaves the preview running. Stop it with the command displayed in Activity and evidence, replacing the final argument with the loop ID:

```bash
bash "$HOME/Downloads/Threadflo-HQ-9.0.0/stop-preview.sh" LOOP-UUID
```

If Docker is interrupted, inspect locally labelled resources for this loop before restarting. The base image is retained for reuse. This release has synthetic integration and Docker simulation coverage. Test the first installation, notifications and preview locally before unattended use.

## Discovery and work queue

Discovery runs on the installed commit when idle, after a revision change, on request and about every 30 minutes while connected. It reads eligible committed JS, TypeScript and SQL files, up to 190,000 bytes each and 48 MB total. It skips private-looking sources, large files, selected generated paths and local changes. It uses import and call patterns, repeated scans, test references, maintenance notes and saved results to rank up to 60 findings. The matching rules can miss indirect, dynamic or renamed dependencies. Branch overlap is advisory. PR screening checks titles and descriptions of up to 100 recent open PRs. It cannot prove complete coverage.

Continuous discovery shares commit and branch references, file names, dependency and table names, check summaries, local capacity, provider statistics and draft references with your private HQ. It does not upload repository contents. The separate existing result sync can include scoped draft patches. Turn off Continuous discovery to stop scanning. Disabling private sync also stops new queue work. Previously synced records remain.

Select up to four independent supported tasks across at most three components, with up to three per component. For isolated numeric array functions HQ can generate 97 differential tests, repeat the original and reject a deliberately broken implementation. A candidate must preserve the sampled behavior and reduce measured array reads by at least 10%. Check counts and work estimates do not establish production speed. Findings without reliable checks stay in investigation.

An entry can wait for another to reach review on the same revision. This orders work without applying the first result. Use Releases to test the combined drafts. Choose a delay of up to eight hours from queueing. Every entry needs its own Mac approval. **Review work queue…** takes the earliest eligible entry. Cancel a stale selection and rescan if its files, checks or revision changed.

The routing proposal uses verified, available Codex or Claude Code builders and a different reviewer. Cursor review is optional. The approval shows named pairs, scope, start count and commit. Each task has two initial launches. Enabling corrections allows two additional build and review rounds per task. These limits count starts, not dollars. Subscription quotas and actual charges require provider billing records. Delayed execution occupies the companion until dispatched or cancelled. Keep the Mac awake, connected and on the same branch. A missed five-minute start window, restart or unavailable account can stop work. No unattended paid retry or provider substitution occurs. Use the Mac stop command for running work. Check retained drafts before retrying. Work is limited to 45 minutes after dispatch. Capacity allows at most two concurrent tasks in a batch and drops to one below 6 GiB free disk or 1 GiB free RAM. Work holds below 2 GiB disk or 128 MiB free RAM.

## Review a release candidate

**Releases** can replay up to four disjoint supported reviewed drafts from the same base, or combine up to four locally available branch heads. Discovery lists up to 32 distinct heads including cached remote refs. It never fetches, pushes or merges into your current checkout. Draft replay checks the patch digest and reviewer record, then reruns each supported check against the combination. Branch assembly uses a disposable Git clone, checks merge conflicts, diff whitespace, changed TypeScript syntax (ts, mts, cts), duplicate migration identifiers and changes to migration history. It does not run branch scripts, type-check the app, apply SQL or validate a live database.

Choose **HQ → Open release candidates**. Find the candidate folder by its queue ID. Compare manifest.json and the SHA-256 in HQ with candidate.patch or candidate.bundle. Keep candidate files private. They can contain project source. Review the diff, application acceptance, permissions, migration rehearsal and recovery path. Record acceptance for planning or hold the candidate with a short evidence note. Neither decision deploys, merges, changes merchant records or approves a new agent run. Decisions are final for that candidate. Build a new candidate after changes.

## Earlier workflows and verification

[Open your private Control Room](https://threadflo-hq.advikharlalka.chatgpt.site/#module:inventory) to see estimates, reported tokens, subscription coverage and additional charges. Version 6.1 adds automatic checks to supported performance tasks. A manual billing entry is separate from the original run. Enter zero only when your provider records support it.

## How a performance run qualifies

The planner uses committed files. Unsupported performance findings remain visible for investigation. Only tasks with a supported check can enter a new automatic performance plan. Existing clipboard workflows keep their explicit scopes. A saved draft, a potential overlap or permission-sensitive reads may leave no runnable tasks. There is no need to repeat a finished run.

The runner checks the exact patch in an isolated checkout before review. The reviewer gets the check result and patch hash. A reviewer pass alone cannot override a failed check. Corrected drafts repeat the checks. HQ reruns approved-for-review tasks together before reporting a complete combined result. Local round folders contain tests.json and the patch digest. Synthetic results do not verify live latency, integration, security or deployment.

| Check | What changes must demonstrate |
| --- | --- |
| inventory-sale | Match 1,920 deterministic stock, sale, purchase, transfer, job and return comparisons plus the large sale. Reduce both product ID reads and median time by at least 10% on 2,000 products and 40 sale lines. Seven warmed samples per revision, batched to reduce timer noise. |
| inventory-read | Match mocked GET responses, permission and query arguments, call order and failure paths in 130 cases. Reduce total simulated read stages without adding stages to any case. Imports and POST stay fixed. The planner holds the known permission-sensitive sequence for investigation. |
| sales-liked | Check 132 cases and reduce reviewed profile batches for liked products. Compare seven-sample synthetic medians. |
| tally | Preserve 16 reports and input integrity plus the 500-item comparison. Reduce measured source ID reads. |
| gallery | Pass 16 synthetic concurrency and error cases and reduce sequential stages on the successful read. |

All measurements run in the bundled JavaScriptCore harness without a provider account, live database or network access. Operation counts measure work, not elapsed time. Machine load affects timings. If a result is inconclusive, inspect the report before approving more attempts.

## Reading billing

The CLI supplies an estimated USD value for some starts. Token counts are partial usage indicators. HQ has no direct billing feed or enforceable dollar cap. Open **Usage by provider and billing** to record confirmed subscription coverage and extra charges for the whole displayed run. Leave missing amounts blank. A saved zero is distinct from unknown. The original usage report stays unchanged. The Mac does not read these private confirmations for billing or dispatch.

## Start here

1. Wait for any live work to finish. Choose **HQ → Pause new sessions**. Retain your previous installer. Use one Mac runner with macOS 14+, Apple Command Line Tools, Git and Node 22.13+ or 24.
2. Unzip Threadflo-HQ-9.0.0.zip in Downloads. Run **Install.command** in that folder. You can also install from Terminal with the command below. Use your usual account without sudo.

   ```bash
   cd "$HOME" && bash "$HOME/Downloads/Threadflo-HQ-9.0.0/install.sh"
   ```

3. Confirm **Connected · pickup paused**, your expected commit and your signed-in founder account. If **Sync results and plan with HQ** is unchecked, enable it once. Review the information transfer before enabling it. This opt-in stays on after restart until you disable it or disconnect.
4. Open **HQ → Open planner in HQ**. Under Agent coordination open **Plans and results**. The latest saved continuation should appear within two refresh cycles if its full local records still exist. For the December 13 run, expect 32 cases, three starts, two passing patches and one missing estimate. Keep the original blocked session as history. **Do not run the gallery or Tally tasks again.**
5. For a new plan, open Inventory in the Living Map on your phone or computer. Expand **Plans and results**, type “Speed up inventory lookups for large catalogues” and press **Prepare plan**. Keep the Mac awake, online, signed in and idle. An empty queue or paused pickup is fine. No model calls are needed to plan.
6. Read the ranked findings, blockers, baseline, checks and exact assignments. If the scope makes sense, choose **Select for Mac review**, then **HQ → Review selected plan…** on the same Mac. Both agents must have passed verification to preview execution. **Cancel** exits without starting work. A web selection alone cannot spend credits. Withdraw before approval to invalidate the selection. Once a run starts, use **Stop saved batch or objective** on the Mac.
7. Only **Run objective** authorizes execution. Review the correction limit, providers and commit first. Each task uses two planned CLI starts, up to six with corrections, for a maximum of 18 over three tasks in 45 minutes. Charges vary. There is no dollar cap. The Mac reports results automatically with sync enabled. No automatic approval, merge, rating change or deployment.

## What sync shares

The Mac queues references to new V4 batches, V5/V6 objectives, review-only runs and continuations. On connection it also checks the latest saved review or continuation and the latest objective. Older unrelated archives are left alone. The worker retries unconfirmed reports and checks the saved result before acknowledging delivery. A sound and menu update signal new results or plans. A pending status can mean a disconnected account, an unavailable original assignment, or incomplete local evidence. Restore the original files and check the connection before considering another run.

Only private HQ receives the component, commit, run and original session IDs, timing and usage figures, paths, check counts, review summaries, digests and eligible passing patch text. Ordinary reads omit the diffs. Use **View synced patches** or the read_mac_run tool for a specific component and run. The companion screens common secrets and identifiers and withholds oversized patches. The limits are 196,608 characters per patch and 350,000 characters per component result. Screening is best effort. Use a trusted checkout without secrets or private merchant records. Raw CLI logs, login tokens, the full checkout and unreviewed edits stay local. Disabling sync leaves previous private records in place. Reports remain in ~/Threadflo-HQ-sessions. The runner removes normal temporary checkouts after checks, preserving drafts, receipts and incomplete work. It never sweeps other worktrees.

A check count belongs to the displayed component. A combined run may have several component reports. Zero observed overlap can also mean timing data was missing. An unknown cost is excluded from the displayed total. The latest results supplement the original status. An agent pass still needs founder review.

## What planning can prove

V6 is a deterministic, read-only backend performance planner. It uses the installed Git commit and reads up to 70 matching TypeScript modules in lib and app/api, never the working copy. It scans for repeated reads, sequential operations and nested lookups, ranks up to eight candidates, and proposes up to three disjoint tasks for the selected component. It checks local drafts, active HQ assignments, recorded results and up to 100 recent open PR titles and descriptions. PR matching and direct import checks are heuristics. Inspect overlaps yourself before approving. Missing GitHub evidence prevents a runnable proposal.

Inspect the proposed baseline, method and blockers before approving. Static findings remain investigation-only in new automatic performance plans. No database, arbitrary shell commands or project scripts run during planning. The Mac rechecks the selected text, commit, expiry, PR snapshot and local drafts before dispatch. Requests wait up to 24 hours and plans expire after one hour. The approval dialog expires in five minutes.

For synchronization issues, check the Mac menu, sign-in and original session. For a changed commit or open PR snapshot, request a fresh plan. To roll back, finish syncing and stop new work before running the previous installer. Keep the 6.0 archive for rollback.

## Earlier tools


## Review without authorizing corrections

1. While connected with pickup paused, choose **Review saved patches only…**. Enter the original session UUID. For V5 use the component session UUID from the report. Use the original Mac and keep the original session folder and committed checkout intact. Normal pickup and the V4 batch switch stay off.
2. Choose **Preview**. Compare the base commit, scope, hash and reviewer against the original HQ report. Cancel to stop without using credits. The preview expires in five minutes.
3. **Run reviews only** sends each unfinished draft to its independent reviewer once, in order. Each start can incur provider charges. Valid requests for changes, rejected replies and escalations leave the other reviews eligible. A failed static check, shared runner failure, cancellation or time limit stops the run. A new preview is needed to retry an interrupted or malformed response. A valid pass, fix or escalation is never automatically repeated. Use **Stop saved batch or objective** to cancel.
4. Choose **Open latest saved-batch report**. Look in `~/Threadflo-HQ-sessions/review-<run UUID>/` for the local report, usage, individual tests and structured responses. Review-only mode runs static checks in an isolated replay. It does not run original behavior suites, resume a V5 objective, call a builder, change the original HQ status, merge, deploy or approve anything. Keep earlier test failures open until independently resolved.

### What changed

- For V3–V5 builds the local runner adds each assigned text file to the brief from the isolated committed checkout or staged correction. New files are marked absent. Reviewers receive the exact diff verified against the full SHA-256 digest. No new shell access is needed. Text above 192 KiB per combined source bundle or review patch stops the handoff. Keep scopes small. Links, unsupported files and detected credentials stop the handoff as well.
- Each evaluated review stores a private `review-response.json` with the expected hash, response hash, validation result and bounded response. The runner redacts common identifiers and withholds suspected secrets. Filtering is best effort. Only use repositories free of secrets and private records. A malformed reply stays rejected and the report explains which validation failed. An interrupted provider may have no reply. Earlier lost responses cannot be recreated.
- The review-only menu command accepts stopped V4 and V5 component batches with complete draft manifests and no accepted verdict for the selected round. It checks the saved metadata, allowed files, provider, commit and bytes again before launch. Git must reconstruct the same staged tree. No background restart launches a reviewer.

## Try it without spending

Choose **HQ → Preview V5 drill…**. The preview reads the component directory and recent assignment statuses. It shows the pinned commit, assignments, files, reviewers, checks and launch limits. **Cancel** leaves HQ unchanged. No model runs during preview.

For a completely local test using simulated agents, use the following commands. These use temporary Git repositories. They do not need HQ sign-in or an agent subscription.

```bash
cd "$HOME/Downloads/Threadflo-HQ-9.0.0"
bash build-engine.sh && node precheck.mjs && node --test objective.test.mjs recovery.test.mjs
```

## First live objective

Choose **Preview V5 drill…**, read the plan and select **Run objective** once if you want to spend the allowance. Uncheck corrections for the first run. No prompt, provider choice or task count is required on the website. Keep the Mac awake and online.

| Order | Living Map component | Builder → reviewer | Check |
| --- | --- | --- | --- |
| 1 | [Inventory](https://threadflo-hq.advikharlalka.chatgpt.site/#module:inventory) | Claude → Codex | 3 available-stock examples |
| 1 | Inventory | Codex → Claude | 3 sellable-stock examples |
| 2 | [Purchase](https://threadflo-hq.advikharlalka.chatgpt.site/#module:purchase) | Claude → Codex | 3 pending-receipt examples |

There are two private HQ session records, three separate drafts and six planned CLI launches. Two corrections per task raise the maximum to eighteen. Real requests can consume credits or incur charges. Check the provider accounts and disable overages as appropriate. There is **no dollar limit** in the companion. The drill uses synthetic values. A passed drill leaves the real product and its ratings unchanged.

After completion choose **Open latest objective report**. Look for two confirmed components, nine passing cases on the combined checkout and the separate patch hashes. **Copy latest V5 follow-up** prepares a review request with component and session IDs for your Threadflo conversation. Paste it into the chat to review the evidence. The companion never sends that follow-up automatically.

## Prepare a real objective

Ask your Threadflo chat to check the installed base, current GitHub work and Living Map IDs. Give each task one independent change, its accepted files and its own checks. Copy only the plan below or a plan using the same format. Choose **Review V5 objective from clipboard…** in the Mac menu. This is a local input format. V5 creates the exact HQ assignments itself.

```text
HQ V5: objective
Goal: Verify independent cap inventory and purchase calculations on synthetic values.
Component: module:inventory
Files: hq-checks/available-v5.mjs
Checks: {"fn":"available","cases":[[[28,3],25],[[10,10],0],[[0,0],0]]}
Export only function available(received, credited) returning received minus credited. No imports.
---
Component: module:inventory
Files: hq-checks/reserved-v5.mjs
Checks: {"fn":"sellable","cases":[[[25,6],19],[[5,5],0],[[0,0],0]]}
Export only function sellable(onHand, reserved) returning onHand minus reserved. No imports.
---
Component: module:purchase
Files: hq-checks/pending-v5.mjs
Checks: {"fn":"pending","cases":[[[30,28],2],[[8,8],0],[[4,0],4]]}
Export only function pending(ordered, received) returning ordered minus received. No imports.
```

- Optionally add a line such as `Base: 435ead7f` immediately after Goal to require an 8–40 character lowercase Git commit prefix. V5 always pins the complete installed commit during preview. It does not fetch or change branches.
- Use 1–4 tasks, up to 3 components and at most 3 tasks in any one component. Keep a component's tasks together. Use at most 16 distinct, non-overlapping literal paths in total. Keep the goal to 220 characters, the clipboard plan to 9,000 characters and each generated request under the HQ limit of 2,400 characters.
- The Mac alternates Claude and Codex by task position even for server files. The other agent reviews. Up to two tasks in the same component can run together. Below 4 GiB free, work runs serially. Below 2 GiB the runner stops. Cursor remains optional in earlier modes only.
- Each task starts at the same committed base. Earlier drafts must not be dependencies. By default components run in order and wait for successful reviews, combined checks and HQ confirmation. To let a later component proceed after a task needs attention, write `Component: module:purchase [independent]` on every task in that component. Components still run one at a time. Within each component, independent tasks keep running. A partial result always names unfinished work. Changes to the checkout, loss of the HQ claim, an out-of-scope edit or a shared runner failure stop the batch. No model output can add another component or alter the budget.
- Supported checks are listed in the V4 table below. Use behavior checks before any ordered component. Static checks can precede independent components and are flagged for manual testing. Combined replay rechecks the approved tests in one temporary checkout. Dependencies, production load and application-level interactions require separate tests.
- The 45-minute budget covers the whole objective. The preview selects two corrections per task by default. Each task permits six starts including the initial build and review, with a maximum of 24 across four tasks. Uncheck corrections to allow just the initial build and review. The preview expires in five minutes. After you approve, the same scope and wording on the same commit are blocked on this installation, even after an interruption. Inspect earlier work and prepare a revised plan for any unresolved task.
- Use **Stop saved batch or objective** to interrupt. During V5, **Pause new sessions** also requests a stop. Existing results stay in the archive. HQ acknowledgement and cleanup can take longer than the active budget. Claim or connection failures stop new launches. Recovery attempts to confirm saved work or mark an interruption. It never resumes model execution on its own. If an unclaimed request remains, cancel that specific session in HQ before enabling ordinary pickup.
- The runner checks the latest 15 visible session records on each component for active work. This is a conflict check, not a global lock across machines. Only use one Mac runner. The preview consults the private HQ site. HQ receives assignments and result summaries. Agent CLIs receive task data and can inspect committed files. Only use trusted checkouts without secrets or private records. The local folders are not security sandboxes.
- **Show session folders** opens the archive. Each objective has an objective-UUID directory with Report.txt, Follow-up.txt and objective.json. Each component has a separate UUID folder with v4.json and the per-task patches, checks and review receipts. Keep the raw JSON local. Reported cost omits unavailable amounts. Process overlap is estimated from observed CLI start and exit events, which may be delayed. It does not measure concurrent model inference.

## Earlier V4 workflow

Use these controls only for a standalone V4 batch. V5 retains V4, V3 and earlier workflows with their own separate allowances. The V4 picker now defaults to two tasks and its stock drill uses the narrower goal that passed the founder test.

## Start with the existing Sales draft

To benchmark the exact V3 Sales draft locally, run this while paused.

```bash
bash "$HOME/Downloads/Threadflo-HQ-9.0.0/check-sales.sh"
```

This optional check expects the original V3 session folder, the exact SHA-256 beginning 93f24fa6dbc7 and commit 435ead7f in the configured checkout. It reads the original file, applies the checked patch only in a temporary folder and removes that folder. Expected results are **0 failed / 132**, 25 → 1 reviewed profile batches for both sizes of liked lists and 25 → 25 for ordinary search. You may see an experimental TypeScript warning from Node. If the session was moved or removed, the check stops. Do not start a duplicate Sales assignment.

To test V4 with simulated agents and temporary repositories, run this without enabling pickup.

```bash
cd "$HOME/Downloads/Threadflo-HQ-9.0.0" && bash build-engine.sh && node --test batch.test.mjs
```

## First live batch

1. Confirm the Claude queue is empty, your CLI accounts are correct, usage limits are set with the providers and both Claude Code and Codex show **Passed**. Keep Cursor off for this drill. Each CLI start can consume allowance or incur charges.
2. From the HQ menu, choose **Copy V4 request → Two-task drill**. Choose **Allow one V4 batch → 2 tasks** and confirm. This switch enables the two providers for one batch. You can leave their ordinary pickup switches off.
3. In [Agent coordination](https://threadflo-hq.advikharlalka.chatgpt.site/#technology:agents), select **Claude Code**, paste the copied request and start once. Keep the Mac online and awake. The drill asks for two tiny stock calculations in isolated drafts using the committed repository. Use only a trusted checkout that contains no private records or credentials.
4. Expect two independent drafts, three examples per draft, a different reviewer on each, and four CLI starts if both pass immediately. Two corrections per task give a maximum of twelve starts for this drill. **Inspect both patches yourself.** A task-level dispute leaves its peers running. A completed V4 session turns off pickup.

## Plan your own work

Copy **Investigate a goal** and replace the example paths and goal. Use exactly one section per independent change, separated by a line containing three hyphens. Optional text below Checks adds task-specific constraints. The first line below requests a read-only investigation across the scopes. Use `HQ V4: batch` to skip that step. Always select Claude Code for the outer HQ request. Other workers cannot interpret the V4 header.

```text
HQ V4: investigate
Goal: Reduce unnecessary catalogue reads while preserving branch visibility and the order of results.
Files: lib/server/sales-catalogue.ts
Checks: sales-liked
Keep ordinary search unchanged. Only request reviewed profiles for the liked product IDs when a liked filter is present.
```

The investigator may report a diagnosis for each supplied scope or stop if it cannot separate the tasks. The companion creates the local queue from these scopes. Agents cannot add files to the approved list, widen the budget or choose commands to run. Limit the entire request to 2,400 characters and 16 distinct literal paths. Do not combine dependent changes. Each task starts from the same original commit and cannot rely on another patch. There is no automatic combined build or merge. Verify interactions separately before integration.

| Check | What it covers |
| --- | --- |
| `gallery` | Only `lib/server/product-media.ts`. Tests all 16 combinations of successful setup, setup throw, rejected read and returned error on two mocked reads. Checks settlement, concurrency, error priority, no extra queries and the empty gallery. |
| `tally` | Only `lib/bridge/shop-reconciliation.ts`. Compares 16 synthetic reports and input immutability with the pinned baseline. Covers duplicate and nested IDs, zeroes, ordering, missing stock and raw numeric formats. Compares serialized hash inputs using a stub. XML and cryptographic hashing need separate checks. |
| `sales-liked` | Only the named Sales catalogue module. Runs the real TypeScript module against synthetic inventory and mocked dependencies, once per version in separate JavaScriptCore processes. Compares 126 responses and profile ID lists, three access/error/local controls and three large searches. Checks counts and result equality. Reports median local timings over seven measured runs after warmup. Network and production latency remain unmeasured. An incompatible or already optimized baseline stops this specific test. |
| `{"fn":"double","cases":[[[2],4],[[0],0]]}` | Synchronous named export function in one self-contained .ts or .mjs file. Up to 50 JSON examples. Dependencies, dynamic imports, asynchronous helpers and type checking are outside this check. |
| `receipt` | The 42,917 receipt cases described below on a standalone .ts or .mjs file. |
| `static` | File scope, patch replay, tree, whitespace, supported syntax and JSON. Static-only results say that behavior is untested. |

Use a project test suite separately for integration, full application behavior and genuine staging performance. A reviewer pass cannot override a failing check. The summary and individual test receipts identify which checks ran.

## Controls and recovery

- Claude handles server and API changes. Codex handles standalone receipt tasks. Other scopes alternate by position. The other provider reviews. You can explicitly opt in to verified Cursor for static reviews. No automatic provider substitution. One provider runs at most one stage at a time. Below 4 GiB free space jobs run serially. Below 2 GiB new launches stop.
- One allowance covers one HQ assignment, up to three local tasks and two corrections per task. Each task gets up to six starts. Investigation can add one start to the entire batch. Maximums are 7, 13 and 19. The cycle has a 45-minute budget, including investigation. Individual providers have shorter limits. Sleeping or disconnecting can delay status reporting.
- The usage report counts launch reservations and shows returned input/output token counts and reported USD where available. Unreported costs are marked unknown. These values can be incomplete or reflect provider estimates. There is no enforced dollar ceiling or live subscription balance. Keep overages disabled if required.
- V4 waits for HQ acknowledgement before dispatch. HQ reveals the queued request only after a claim. An unrelated request at the front of the Claude queue can therefore be claimed and blocked. Check the queue first. **Stop V4 or V3 and pause** requests cancellation. Use **Pause new sessions** before upgrading.
- A restart at a saved, idle checkpoint requires rearming the original providers and a sufficient task limit. A possible in-flight start blocks automatic replay. Inspect the provider and saved drafts before requesting new work. Delivery retries reuse the same claim. The final HQ report must match the local receipt.
- **Show session folders** opens the archive. Each V4 folder holds v4.json and task-N/round-N/ folders with cumulative patches, SHA-256 hashes, review and test receipts. The per-task repair history uses the V3 cycle format. Completed tasks are retained even when another task fails. Cleanup of interrupted checkouts is manual.
- The agents see the request and committed checkout. The isolated Git copies and file checks help constrain captured changes. They cannot guarantee that a CLI never inspects other files. This legacy workflow cannot promote or deploy. The separate Loops menu permits explicitly scoped local promotion.

## Earlier workflows

V3 and V2 remain available separately. Their allowances cannot start a V4 batch.

## V3 receipt drill

Check your HQ queue and account limits before enabling agents. Enabling an agent also lets it pick up ordinary work. Keep the Mac awake and online. The V3 switch is independent of the V2 switch.

1. Enable **Claude Code** and **Codex on Mac**. Choose **Allow one V3 session…** and select **1 correction**. Leave Cursor off unless separately verified.
2. In [Agent coordination](https://threadflo-hq.advikharlalka.chatgpt.site/#technology:agents), select **Claude Code** as builder. Use **Copy V3 request → Receipt drill** in the menu, or paste the following line alone. Start once.

   ```text
   HQ V3: receipt drill with codex
   ```

3. The companion places the faulty receipt function from the V2 exercise in an isolated checkout. It gives Codex the requirements and exact patch, withholding the defect location and builder commentary. Codex reviews. The runner tests the patch. Claude receives the findings and the first failed case. Codex reviews the corrected version from a fresh checkout. The runner tests that version separately.
4. Inspect **Sessions & decisions**. Expect two distinct patch hashes, 630 failing inputs in round 0, zero failures in round 1 and a final pass from the reviewer. Inspect the round 0 review to see whether Codex independently spotted the equality bug. A correction can also be triggered by the runner if the reviewer missed it.
5. This drill uses up to three agent starts with one correction, since the initial patch is bundled. A successful session ends in founder review and V3 disarms. Use **Pause new sessions** if no other work is planned.

## V3 custom tasks

Use Claude Code or Codex as the selected builder and a different verified reviewer. Only the Mac understands V3 routing. A cloud worker can claim a Codex assignment before the Mac does. Prefer Claude as builder for Mac-only pickup. Do not submit a V3 prompt to an older runner.

### A behavior check you define

```text
HQ V3: review with codex
Files: hq-checks/available.mjs
Checks: {"fn":"available","cases":[[[28,3],25],[[10,10],0],[[0,0],0]]}
Create a standalone export function available(received, credited) returning the number of caps still in stock. Assume nonnegative integer inputs with credited no larger than received. No imports.
```

Each test is a pair containing an array of arguments and one expected JSON value. Use 1–50 examples. Supply exactly one self-contained .mjs file with a synchronous named export function. Inputs and outputs must be plain JSON values. The helper checks the function body in JavaScriptCore, without module loading, Node APIs, browser APIs or native callbacks. It has a short process timeout. Expected answers are compared outside the helper. Do not use untrusted code or secrets. These checks do not replace an application integration test.

### A normal implementation with static checks

```text
HQ V3: review with codex
Files: hq-checks/example.mjs, hq-checks/example.md
Checks: static
Create a small pure function for calculating pending quantities from ordered and received amounts. Reject invalid quantities. Document the API and two examples in the markdown file.
```

Replace these paths and instructions with the real request. List up to 16 literal relative paths. No wildcards, spaces, hidden files, credential files or agent configuration. Use the same three header lines. The first line can end with codex, claude or cursor. Cursor is review-only. The full request must fit within 2,400 characters. The builder may change a subset of the list. An empty patch stops the session. Only captured changes pass to later rounds.

| Checks line | Automatic verification |
| --- | --- |
| `Checks: static` | Reconstruct the patch, compare the Git tree and paths, check whitespace, parse JSON and check supported JavaScript and TypeScript syntax. Other paths get structural checks only. No behavior claim. |
| `Checks: receipt` | Also exercise one standalone receipt function using the 42,917 inputs from the drill. |
| `Checks: {"fn":"…","cases":[…]}` | Also run the supplied pure-function examples in the separate helper. |

The receipt contract allows nonnegative safe integers with credited ≤ received ≤ ordered. Return available as received minus credited and pending as ordered minus received. Invalid input must throw RangeError. The test set contains 7,770 valid and 35,147 invalid tuples. It covers zero, full receipts, returns for credit, upper integer boundaries and non-integer inputs. It is a sample of the input domain.

JavaScript .js and .mjs files are checked as modules, .cjs as CommonJS. TypeScript .ts, .mts and .cts checks use Node's built-in transformer where available and require a current Node release. They do not type-check. TSX, JSX and other formats get structural checks only. For a full application, run the relevant project tests separately before approving. The runner never interprets a command suggested by an agent as a test command.

## Limits and decisions

| Maximum corrections | Normal task, maximum CLI starts | Receipt drill, maximum CLI starts |
| --- | ---: | ---: |
| 1 (default) | 4 | 3 |
| 2 | 6 | 5 |
| 3 | 8 | 7 |

One allowance applies to one V3 assignment. It resets after completion, pause or quit. The cap counts agent launches, excluding status checks. It does not cap internal requests, tokens or money. Check billing directly with each provider. The companion budgets 45 minutes for the cycle and up to 15 minutes per agent start. Time spent asleep or disconnected can delay reporting. No fallback provider is substituted.

- A reviewer must return a structured pass, concrete findings or an escalation tied to the current full SHA-256 digest. A reviewer pass cannot override a failed test. Corrections run in a new checkout containing the previous patch. The reviewer receives the new patch and task without the builder's interpretation.
- Disputes, repeated issues, identical or cycling patches, provider failures, changed commits, missing consent, excessive scope, malformed reviews and exhausted limits stop the cycle for the founder. There is no automatic merge, approval, publish or deployment step.
- One assignment and one Mac claim cover all rounds. Acknowledgement from HQ precedes each new launch. **Stop V3 and pause pickup** requests cancellation and disables pickup. **Pause new sessions** allows the current CLI to finish but prevents further V3 stages.
- The companion retries interrupted delivery of a saved result and verifies the returned HQ text. On restart between stages, enable both agents and allow a V3 session again with at least the original limit. The existing checkpoint retains its original budget. If a CLI may already have started, recovery stops instead of spending the allowance again. Inspect the local record before authorizing any new session.
- **Show session folders** opens the local archive. Each session keeps v3.json and numbered round folders with draft.patch, draft.json and, when complete, review.json and tests.json. A patch is cumulative against the original commit. Successful intermediate clones are removed after capture or grading to limit disk use. Interrupted work may leave a checkout for inspection.
- HQ stores a short result. Agent processes receive the authorized task and can see committed code. Files and summaries are screened on a best-effort basis. Use trusted projects only. Folder isolation and scope checks cannot guarantee that a provider never reads unrelated files or uses additional resources.

## Offline checks for developers

```bash
cd "$HOME/Downloads/Threadflo-HQ-9.0.0"
bash build-engine.sh
node precheck.mjs
node --test --test-concurrency=2 test.mjs verification.test.mjs handoff.test.mjs profile.test.mjs cycle.test.mjs batch.test.mjs objective.test.mjs recovery.test.mjs
```

These use temporary Git repositories, simulated provider commands and the real local test engine. With Node 24 and the trusted HQ v8 checkout at 01329391 and its dependencies, run `node integration.cjs /path/to/checkout` to exercise the in-memory HQ routes and session bridge. No real agent credentials are needed.

## Optional V2 sessions

1. Verify both agents individually. Existing Passed results count. Keep the machine awake and online, with free space for the builder and a second checkout.
2. Review your HQ queue. Enable only those two providers and turn on **Allow V2 handoffs**. Enabling providers also allows ordinary queued work for those providers. You can use **Pause new sessions** to prevent another stage from starting. It does not interrupt a running stage.
3. Choose **Copy V2 request → Review with Cursor**. Go to the relevant Living Map component, choose **Codex** as builder and paste the copied line. Put the actual task on the next line. Example for a synthetic repository with an existing local test runner:

   ```text
   HQ V2: review with cursor
   Add a synthetic test for a partial receipt of 28 out of 30 caps. Check that two remain pending. Run only the affected local test if available. Report any missing dependencies. No production data, installations or external calls.
   ```

4. Start the session once. Review the combined result under **Sessions & decisions**. Use **Show session folders** to inspect the patch and version locally. A result in Review still requires a founder decision. Nothing gets pushed, merged, published or rated automatically.

| First line | Select in HQ | Work performed |
| --- | --- | --- |
| `HQ V2: draft` | Codex or Claude Code | Save one draft and stop |
| `HQ V2: review with cursor` | Codex or Claude Code | Build and pass to Cursor |
| `HQ V2: review with claude` | Codex | Build and pass to Claude Code |
| `HQ V2: review with codex` | Claude Code | Build and pass to Codex |
| Exact `HQ V2: review draft …` line from a prior result | Any verified agent except the original builder | Review a saved draft, no new build |

### Review later

While Cursor is cooling down, you can use **Draft only** with an already verified agent. Each draft includes a final line containing the original session ID and a SHA-256 fingerprint. Copy that entire line, paste it into a new request on the same component and add your review focus beneath it. Select the reviewer in HQ. Keep the same Mac, checkout commit and original session folder. The companion checks the saved HQ result and local draft before running the reviewer. The original session must still appear in HQ's latest 15 component sessions. If the reference cannot be verified, the request stops.

### Evidence and limits

- One linked session uses one HQ claim. The reviewer is a local stage and creates no new HQ assignment. Both selected providers must be enabled and have a latest Passed verification. Preflight checks account readiness again. V2 supports a maximum of one builder and one reviewer per request, each limited to 45 minutes. There is no automatic repair cycle, dollar cap or paid fallback. Confirm usage limits directly in each provider.
- A Codex request can also be claimed by the existing cloud worker. Only the V2 Mac companion understands these headers. Confirm a Mac claim and a V2 receipt before relying on a handoff. For Mac-only pickup when both are verified, choose Claude Code as builder. Keep other runners closed. The Mac cannot prevent another authorized worker from claiming a shared Codex task first.
- The app takes the committed local Git revision. Unsaved and uncommitted work stays out. It records the commit, changed paths, staged tree, SHA-256 patch checksum, CLI versions and summaries. A separate checkout verifies clean patch replay. The reviewer gets a temporary text copy of the diff and the same staged tree. The final check detects changes to the reviewer checkout. Test command counts are observations from Codex events only. Failing tests remain visible and can be investigated by the reviewer. A clean patch replay does not establish product correctness.
- Session files under `~/Threadflo-HQ-sessions/<session ID>/` include `work/`, `draft.patch`, `draft.json`, `stages.json` and, for reviews, `review/` and `review.json`. Local copies are retained for you. Reports and version references go back to HQ. Providers receive code and prompts as needed for their role. Only use trusted repositories free of credentials and private records. Screening for sensitive changes is best effort. Local folders are not security boundaries.
- Current limits are 100 changed paths, 8 MiB combined changed source files and a 2 MiB UTF-8 patch. Binary, symlink, sensitive configuration and whitespace errors stop the handoff. Ignored untracked files and dependencies are excluded. A changed commit, mismatched patch, disabled reviewer, invalid verification or rejected claim stops dispatch. A restart blocks unfinished work instead of running a provider again. If a saved report fails confirmation, compare the HQ result with the local receipt.
- A prompt without the V2 first line follows the ordinary single-agent path. No existing automation or hosted code is modified by installing this companion.

## Verify one agent

1. Wait for **Connected · pickup paused**. Check that the commit shown is the version you intended. The **off** label on the ordinary agent toggle is expected.
2. Check your CLI account and billing first. Use **Verify Codex on Mac**, **Verify Cursor** or **Verify Claude Code**. The confirmation button authorizes one real CLI run and a private HQ check session. Cancel leaves the queue untouched. Sessions can consume allowances or incur charges. There is no live balance lookup or dollar cap. Keep overages disabled. Run one check at a time.
3. Look for **Passed** in the Verify row. Hover for its time. In [Agent coordination](https://threadflo-hq.advikharlalka.chatgpt.site/#technology:agents) open **Sessions & decisions** and match the provider and commit. No scores are changed.
4. Once finished, re-enable only the regular agents you want to process queued work. No additional checks run automatically.

The synthetic verification uses a small random stock calculation in an empty temporary folder. The provider gets synthetic numbers and a one-time response code. It does not get the repository or the HQ component history in its prompt. A successful CLI exit by itself is insufficient. The reply must match the arithmetic and code exactly, then the Mac must confirm the session ID, provider, Mac claim owner, final state and exact saved report. HQ stores a short local grading summary, never the raw model reply. The Mac keeps up to 90 check receipts in ~/Library/Application Support/Threadflo HQ/verification.json. Checks attest to a single run, not software development quality, branch readiness or agent-to-agent patch transfer.

## Limits and failure handling

- One check per provider on this installation per rolling 24 hours after an attempt is recorded, one CLI invocation per check, two-minute CLI timeout. Billing may vary by provider. The check does not control provider-internal requests or external workers.
- Codex requires ChatGPT CLI authentication. Claude requires a recognized direct claude.ai login. A Bedrock, API or unknown Claude login blocks the check. Cursor requires a logged-in Cursor CLI. Check Cursor usage limits separately. The same preflight also runs on V2 stages. Claude is checked again before ordinary work and linked tasks. Codex and Cursor keep their existing configuration.
- **Agent already has queued work** means that no new check was created. **Claim lost** means another worker claimed or changed the session. A cloud Codex worker can win the race on HQ v8. Only a matching Mac readback passes.
- **Incorrect response** means the output did not match exactly, including format. **Unverified** means the saved review could not be confirmed. Look in HQ before taking further action. If the app restarts mid-check it will retry delivery of saved results or mark the interrupted check blocked. It will not automatically launch the model again.
- If a provider is missing, confirm its command works in Terminal. Use `codex login status` or `cursor-agent status`. For the HQ Claude profile run `node "$HOME/Downloads/Threadflo-HQ-9.0.0/sign-in.mjs"` while paused. This starts sign-in if needed. Keep browser links, sign-in codes and account details private. After a CLI path change re-run the installer. Never send login tokens to HQ.
- Active checks run while the Mac is online and awake. A temporary directory is not a security boundary. Use trusted tools and accounts.

## Regular sessions

The app sends queue requests to the fixed private HQ origin using a dedicated WebKit session. It passes only requests and replies over private pipes. CLI login details are handled by the CLI. No personal browser profile is read. The app polls about every nine seconds when enabled. A session already claimed by another worker is skipped.

Each job gets a separate shallow local clone of the installed branch's current committed HEAD under ~/Threadflo-HQ-sessions. Uncommitted changes are excluded and the clone's remote is removed. No fetch, push, merge or release step is included. The selected agent receives the brief and can inspect committed files. Use a trusted checkout without private records or credentials. A clone is not a virtual machine. Provider permissions and limits still apply. Cursor runs in ask mode, Claude uses file tools, and Codex can edit and test locally. Jobs time out after 45 minutes.

Pickup pauses below 2 GiB available. Completed work is retained for inspection. Review disk space periodically. Pending claim and result data stay in the app's private support directory until HQ acknowledges or closes the claim. If a job is interrupted, inspect its folder. The app reports the interruption on reconnection and does not automatically rerun that job. A revoked job is stopped once the service receives HQ's conflict response.

## Pause or remove

**Pause new sessions** turns off local providers and lets active work finish. **Quit until next login** closes the app and can interrupt work. **Disconnect and clear sign-in** clears this app's web session and quits. Before uninstalling, pause, wait for any pending review to sync, then disconnect. Run the following to remove the app and login item while preserving work folders and your CLI accounts.

```bash
bash "$HOME/Downloads/Threadflo-HQ-9.0.0/uninstall.sh"
```
