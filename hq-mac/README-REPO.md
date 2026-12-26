# Threadflo HQ for Mac, in this repository

This folder is the founders' menu-bar app, Threadflo HQ 9.0.0, changed to work with the HQ worker queue in this repository (`docs/architecture/hq-shared-worker.md`). The first commit that added this folder is the app exactly as received, so `git log -- hq-mac` shows every change since.

`README.md`, `VERIFICATION.md` and `VERIFICATION-5.1.md` are the original 9.0.0 documents. Where they describe site pickup, V2, V3 or V4 requests, private sync, operations or loops, this file is right and they are out of date.

**Not yet built.** `main.swift` was edited without a Swift compiler and `install.sh` has not been run. Expect to fix build errors on the first install. The Node modules are tested (`npm run test:hq-mac` at the repository root).

## What changed

- The app talks to one server: the HQ address you give `install.sh`. The ChatGPT-hosted site, the hidden browser window and its sign-in are gone.
- HQ work arrives only from the worker queue, one job at a time.
- A job runs only after a founder approves its exact plan, and a person confirms the same plan, by digest, on this Mac. With **Run small jobs without asking** switched on in the menu, small jobs skip that click. It is off by default, and this Mac alone decides what is small (`size.mjs`; the rule is in `docs/architecture/hq-shared-worker.md`, "Big and small jobs"). You get a notification when one starts, and **Stop HQ job** works.
- The device key is in the macOS keychain. The Node process never sees the key or an access token.
- Patch files are kept on this Mac under `~/Threadflo-HQ-sessions/`. HQ gets digests and a receipt, never the text of a patch.
- A finished build job opens one draft pull request when its approved plan says so, or when a founder asks in HQ (see "Draft pull requests").
- The Mac shows a notification when a plan a founder approved waits for confirmation here, when a job it ran has a result or verdict, when a job stops, and when a subscription runs out of tokens. macOS asks once whether Threadflo HQ may show notifications (System Settings › Notifications › Threadflo HQ changes it later). Clicking one opens the job in HQ. Only the job's title is shown. Nothing is announced about what a person did at this Mac: a declined or stopped job is silent here. Run `install.sh` again to get this.

## Install

You need macOS 14 or newer, Node.js 22.13 or newer, Apple's Command Line Tools, a clone of `Mady356/threadflo` on the branch you want to work from, and the Claude Code and Codex CLIs signed in (`bash hq-mac/setup.sh` sets up the separate Claude profile, as before). Gemini CLI is optional (see "Gemini on this Mac"); the installer says whether it found `gemini`.

1. In Terminal, from your checkout: `bash hq-mac/install.sh https://your-hq-address`
   Leave the address out to be asked for it. With no address the app installs but shows "Not enrolled".
2. The HQ menu appears in the menu bar.

## Enrol this Mac

1. In HQ, create a one-time code for a new Mac. It works once and expires after 10 minutes.
2. In the HQ menu choose **Enrol this Mac…**, enter the code and a name.
3. The menu shows "Enrolled · your-hq-address".
4. Optional: under **HQ job agents**, choose who builds and reviews (for example **Gemini and Codex**) and who plans prose goals.
5. Verify every agent you chose: **Verify Codex on Mac**, **Verify Claude Code**, **Verify Gemini on Mac**, and **Verify Local on Mac** or **Verify Cloud on Mac** if you use an open model. Each runs one small synthetic check, once a day at most (an open model: once a day per model after a pass; a failed check can be run again).
6. Choose **Accept HQ jobs on this Mac**.

To stop taking jobs, choose **Pause HQ jobs**. To remove the key, choose **Forget this Mac's enrolment…** and revoke the Mac in HQ.

## What the app does with a job

1. It claims one job and builds a plan from it. A V5 objective is planned from committed files with no agent. A prose goal is planned by one read-only agent start (see below).
2. It sends the plan to HQ and waits. The wait can last hours and survives sleep.
3. When a founder has approved the plan in HQ, the Mac shows the plan, the files, the limits and the plan digest. Check that the digest matches the one in HQ, then choose **Run approved plan** or **Cancel**. The dialog says whether the Mac counts the job as big or small, and why.
4. It runs the plan with the agents the plan names, in throwaway clones, for 45 minutes at most.
5. It reports the result to HQ and keeps the patches on this Mac.
6. If the approved plan says so, it checks the patches again and opens a draft pull request.
7. It checks that pull request on top of `main`, and merges it only after a founder pressed Merge in HQ or Slack. The one exception is a small improvement HQ started itself, while the founder who enrolled this Mac allows that in HQ (`docs/architecture/hq-improve.md`): HQ then asks for the merge.

## Draft pull requests

You need the GitHub CLI signed in (`brew install gh`, then `gh auth login`), a git name and email (`git config --global user.name` and `user.email`), and a GitHub sign-in that can push to the repository. The app uses these as they are and never reads a token. When one is missing, the plan says the patches stay on this Mac, and why.

The push goes to a new branch `hq/job-…` and the pull request is always opened as a draft. After a founder pressed **Merge** for exactly that commit, the app checks it once more, marks it ready and merges it. After **Change this**, it closes the old draft with one note once the new one exists. The app itself never decides to merge, never deletes a branch and never force-pushes. The checks need `node_modules` in the checkout to match `main`: when HQ says the packages differ, run `npm ci` there. They need git 2.38 or newer, and a type check takes several GB of memory for some minutes. Some files are never sent: `docs/architecture/hq-shared-worker.md`, "Delivery", has the list and every check. Run `install.sh` again to get this.

## What it can run today

A job names the exact version of the code it is for, with components the HQ session covers. **The Mac moves its checkout to that version by itself** (`follow.mjs`), before it plans and again after the approval, so nobody has to run `git pull` after a merge. It downloads `main` with this Mac's own GitHub sign-in and moves only between commits already on `main`, with no hook. It leaves the checkout alone, and the job stops with the reason, when:

- there are uncommitted changes or commits that exist only here (`checkout_changed`),
- the version is not on `main` (`baseline_not_on_main`),
- `main` could not be downloaded (`update_failed`).

Use a checkout kept for HQ, such as `~/threadflo-hq-app`, not one you work in: it can also move back for a job queued before a merge. The app itself changes only with `install.sh`. The menu says "app update ready, run install.sh" when the app is older than the checkout.

- **A V5 objective**, the same text you would paste into **Review V5 objective from clipboard…**, is used as it is.
- **A prose goal**, which is what HQ creates today, is planned on this Mac first. One read-only agent (the planner chosen under HQ job agents, Codex by default; never Cursor) reads a fresh clone of that commit, with no remote, for up to 10 minutes, and proposes a V5 objective for the pinned components. The proposal must pass the same rules as a pasted objective and a private-text screen, or the job fails with `plan_rejected` (never retried). HQ then shows "Planned on <this Mac> by <agent> from the prose goal" with the prose and the exact objective, and a founder approves that. This Mac keeps the objective text in `worker-job.json` and, after the approval, rebuilds the plan from it without planning again. A different Mac, or this Mac after a reinstall, cannot run it: the job fails with `plan_unavailable`. Queue it again to plan afresh.
- Text in a retired `HQ V2`/`V3`/`V4` format is refused with `packet_unsupported`.

## Read-only checks (steward jobs)

A founder can ask this Mac, from HQ's Work page, to run one of four checks: **Check releases**, **Check PR stacks**, **Triage findings** and **Compare evaluations**. They are jobs on the same queue with the same two approvals, and they only read.

- **No agent or model starts.** Each check is code from this repository (`lib/living-map/agents/`), run by Node in a throwaway clone of the job's commit under `~/Threadflo-HQ-sessions/steward-<id>/`, with no remote, deleted afterwards. 10 minutes at most. The plan is fixed by the job, so nothing on this Mac changes it.
- **The dialog** asks "Run this read-only check on this Mac?" and shows the check, what it reads, the commit and the plan digest. Choose **Run check, read only** or **Cancel**.
- **GitHub.** Check releases and Check PR stacks read GitHub through `gh`, the GitHub CLI. Install it (`brew install gh`) and sign in once in Terminal with `gh auth login`. The app never asks for, reads, shows or stores a token: `gh` keeps its own sign-in, and the app only checks `gh --version` and `gh auth status`. Every request is `gh api --method GET repos/Mady356/threadflo/…`. Without `gh` the job fails with `gh_missing`; signed out, or with GitHub unreachable, with `gh_not_signed_in`. It fails before a founder is asked to approve.
- **Triage findings and Compare evaluations** need nothing extra and do not read GitHub. Compare evaluations runs the repository's own scoring scripts in the clone.
- **What goes to HQ:** a short report of rows (a status, a title, a sentence, and a pull request number or two commit ids for a link), 15,000 characters at most, screened for private-looking text. No file contents. Nothing is written on this Mac or anywhere else.
- **Still required:** this Mac claims jobs only while the agents chosen under HQ job agents are verified, as for any job, even though a check starts none of them.
- **Check on a real Mac before relying on it:** that the dialog appears with this wording (the Swift was edited without a compiler), that `gh` signed in through the keychain works from the app's environment (`PATH`, `HOME` and a few others only), and that GitHub lists this repository's deployments. None of this ran here: the tests use a simulated `gh`.

## Parts of a plan

**Work → Plans → Build the next part** in HQ builds the next steps of a plan in `docs/plans/` on this Mac and opens one draft pull request (`parts.mjs`; `docs/architecture/hq-shared-worker.md`, "Part jobs"). It always asks here first, runs up to 4 hours, and keeps its patch in `~/Threadflo-HQ-sessions/part-<id>/`. Its checks run inside the same macOS sandbox as a loop's tests, with the TypeScript compiler added. Not yet run on a real Mac: the tests use real git with stand-ins for the agents, GitHub and the sandbox.

## HQ job agents

Under **HQ job agents** a person chooses, on this Mac only:

- **Build and review**: Claude Code and Codex (default), Claude Code, Codex and Gemini, Gemini and Codex, or Gemini and Claude Code. Task 1 is built by the first and reviewed by the second, task 2 by the second and reviewed by the next, and so on. A reviewer is never the builder.
- **Cursor builds**, with Claude Code, Codex or both reviewing. Cursor then builds every task, so most of the work uses its allowance, and the others take turns reviewing. Cursor never edits files or runs commands: its CLI would need `--force` for that, which also allows commands. It runs in ask mode with its sandbox on and answers with its edits; the app checks each one against the task's approved files and writes them into the throwaway clone, all or none (`cursor.mjs`). A malformed or out-of-scope answer stops that task. Cursor never plans or judges; for a judge job the planner chosen here is the second judge. The app does not recognise Cursor's out-of-allowance message yet: such a start fails as an ordinary error. Turn on **Cursor** and pass **Verify Cursor** first. Not yet run with a real Cursor CLI. The app needs `--print`, `--mode`, `--sandbox` and `--output-format`: if a newer version (Cursor is now called Grok Build) drops one, the menu says "Update CLI" and Cursor is not used.
- **Plan prose goals with**: Codex, Claude Code or Gemini, all read only.

- **Open model for simple tasks**: **Off** (default), **Local (Ollama)** or **Cloud (OpenRouter)**. Below it: **Local model: …** (a plain Ollama tag, default `qwen2.5-coder:32b`), **OpenRouter model: …** (default `qwen/qwen3-coder:free`), **Cloud model key…** and **Forget cloud model key**. See "The cloud model" and "The local model" below. An `hq-team.json` saved by an earlier build is read as before: its "local model builds simple tasks" switch, when on, becomes **Local (Ollama)**.

The plan names the builder and reviewer of every task, so a founder sees them in HQ and the Mac dialog shows them again. The choice can change only while HQ jobs are paused and no job is held or waiting for approval. HQ cannot change it. Every agent chosen must pass its Verify check before this Mac claims jobs.

## The cloud model

A free open model on a cloud service for tasks that need little thinking, called from this Mac. Nothing heavy runs on the Mac: a 32B model on Ollama made it unusable, which is why this exists. The subscriptions still do everything hard and review everything the open model writes. No paid hosting.

- **Where code goes.** With **Cloud (OpenRouter)** chosen, the text of a simple task and the files its builder reads are sent to OpenRouter and the model you chose. Free tiers may log prompts. HQ's job page and the Mac dialog both say "Simple tasks are sent to OpenRouter (<model>). Free tiers may log prompts." and every plan names the service and model in `openModel`, so both approvals cover exactly that.
- **Set up** (nothing is installed, and the installer contacts nothing): create a key at <https://openrouter.ai/settings/keys> (a free account is enough; the free limits are at <https://openrouter.ai/docs/api/reference/limits>). In the HQ menu: **HQ job agents › Cloud model key…**, then **Verify Cloud on Mac**, then **Open model for simple tasks › Cloud (OpenRouter)**. The choice is refused until Verify Cloud has passed for that exact service and model. Pick a model whose id ends in `:free` and that supports tool calling.
- **The key.** Typed into a secure field and stored only in the macOS keychain (service `in.threadflo.hq.companion.worker`, account `cloud-openrouter`). The Node process is told only that a key exists. Right before one cloud start it asks the app for the key, puts it in that one child's environment as `OPENROUTER_API_KEY` (the variable Codex's `env_key` names) and keeps nothing. The app answers only while a check you started or a run you confirmed is in progress. The key is never in a file, a log, the arguments of a process, a plan, an event or a receipt. **Forget cloud model key** removes it; also delete it on the OpenRouter site.
- **How it runs.** Through the Codex CLI (inspected: 0.179.0) with a provider defined on the command line: `-c model_provider="hqopenrouter"`, `-c model_providers.hqopenrouter.base_url="https://openrouter.ai/api/v1"`, `env_key="OPENROUTER_API_KEY"`, `wire_api="responses"`, `-m <model>`. The address is fixed in `cloud.mjs`; it never comes from HQ or a setting. The sandbox is the local builder's: `--sandbox workspace-write` with `sandbox_workspace_write.network_access=false` for a build, `--ignore-user-config`, `--ephemeral`, hooks off. `shell_environment_policy.inherit="core"` keeps the key's variable away from the commands the model runs. No OpenAI sign-in is used.
- **Cloudflare Workers AI is not offered.** Codex 0.179.0 speaks only the Responses API (`wire_api = "chat"` is refused). Cloudflare serves the Responses API for `@cf/openai/gpt-oss-120b` and `gpt-oss-20b` only, and only without streaming; its other models, the Qwen coder models included, are chat-completions only. `cloud.mjs` lists it as not usable and says why.
- **Same rules as the local model.** Simple tasks only (see "Difficulty" below); it never plans and never reviews; a subscription agent from your builders reviews each task; one correction and 10 minutes per start (`cloudCorrections`, `cloudMinutes` in the plan's limits). As a second guard, a task with any path about money, stock, tax, sign-in or access, the database or settings is planned as hard for a cloud model even if it arrives marked simple.
- **Free-tier limits.** A rate limit or quota answer from the service (HTTP 429, "Rate limit exceeded", "Quota exceeded") is recorded like a subscription out of tokens, with the reset time when the service gives one, else for 60 minutes. While it lasts, new plans give simple tasks to your subscriptions and say "planned around the cloud model". A hard task never goes to the cloud. A limit hit during a run hands the task to the backup the plan names (below). Only a plan with no backup stops with `provider_exhausted`, as for a subscription.
- **Who takes over.** The plan names a backup for every task an open model builds: another subscription agent of this Mac, never the task's reviewer (Cursor, when it is in the team). With one subscription left there is none. The backup takes over once, when the open model gives no result, hits its limit, has its answer refused, disputes the task, repeats a mistake or fails review after its one correction. It starts from the original files, the same reviewer reads its work, and it may correct its own draft once. So such a task may use 8 starts, not 4, and the plan's `maxStarts` says so. A reviewer's `escalate`, a pause and a stop never hand over. The same holds for the local model. HQ's Work page counts how often it happened.
- **Verify Cloud on Mac** needs a key first ("Add a cloud model key first"). It sends one synthetic question, read only, from a new empty temporary folder, with a 120 second limit.
- **Saved drafts.** **Review saved patches only…** works for a cloud-built draft. **Continue saved batch…** does not correct one: code goes to a cloud service only inside an HQ job, where both approvals name the service.
- **Removing Ollama.** If you no longer use the local model: `ollama rm qwen2.5-coder:32b` (or the model you pulled) and `brew services stop ollama`. Choose **Off** or **Cloud (OpenRouter)** first.
- **Check on a real Mac before relying on it:** that Verify Cloud passes with your key, that the model you chose accepts Codex's tool calls and edits files in the clone, whether macOS asks for keychain access again after the app is reinstalled (each install signs it afresh), and what OpenRouter's privacy settings say about logging for the free model. None of this ran here: the tests use a simulated CLI and a simulated service on loopback.

## Usage per job

- When a job finishes, its receipt holds a small usage summary, and the Mac sends the same summary as one last `usage` event: per task and per role (planner, builder, reviewer) the agent, the model when this Mac knows it (an open model's name), how many starts, the seconds its CLI processes ran, and the input and output tokens the CLI reported. Each row says whether it ran on a subscription, the local model or a cloud free tier.
- Tokens are `null` when the CLI reported none: nothing is guessed. `reported` says how many of a row's starts the token sums cover. A `usdEstimate` appears only where a CLI printed its own cost estimate for a start (Claude Code's `total_cost_usd`). No price is worked out by the app, and a subscription's real cost is not known here.
- A job that stops early still sends the `usage` event for what ran.

## The local model

A free model on this Mac for tasks that need little thinking. The subscriptions still do everything hard and review everything the local model writes.

- **Set up** (not done by the installer): `brew install ollama`, `ollama pull qwen2.5-coder:32b` (or another model your Mac's memory can hold), then `brew services start ollama` or `ollama serve`. In the HQ menu: **HQ job agents › Local model: …** if you pulled another model, **Verify Local on Mac**, then **Open model for simple tasks › Local (Ollama)**. The choice is refused until Verify Local has passed for that exact model.
- **How it runs.** Through the Codex CLI (inspected: 0.179.0) with `--oss --local-provider ollama -m <model>`, keeping Codex's sandbox: `--sandbox workspace-write` with `sandbox_workspace_write.network_access=false` for a build, `--ignore-user-config`, `--ephemeral`, hooks off. `CODEX_OSS_BASE_URL` is `http://127.0.0.1:11434/v1`: loopback only. Codex's sandbox covers the commands the model asks to run, not Codex's own request to the model, so the model is reached on loopback while those commands still have no network at all (loopback included). No OpenAI sign-in is used.
- **Nothing is downloaded during a job.** Codex pulls a model that Ollama does not have. The app asks Ollama (`GET http://127.0.0.1:11434/api/tags`) before every local start and never starts Codex for a model that is not already pulled.
- **Difficulty.** Every task in a plan says `Difficulty: simple` or `hard`. Simple is only a copy or text change, a rename, a small fix in one file, tests for code that exists, or a first-pass review. Missing or unknown is hard. The Mac also forces hard when a task has more than two files or any path about money, prices, stock, tax, sign-in or access, migrations or schema, server routes, or build and deployment settings (`difficulty.mjs`).
- **Who does what.** With **Local (Ollama)** chosen, simple tasks are built by the local model and reviewed by a subscription agent from your builders. Hard tasks go to two subscription agents as before. The local model never reviews and never plans. The plan says so per task, so HQ shows "Local model (<model>) · reviewed by <agent>".
- **Smaller limits.** A local-built task gets one correction (not two) and 10 minutes per start (not 15). The plan's limits say so (`localCorrections`, `localMinutes`).

## When a subscription runs out of tokens

- The app recognises each CLI's own usage-limit message (Codex "You've hit your usage limit … try again at …", Claude Code "You've hit your limit · resets …", Gemini "Your quota will reset after …" and `QUOTA_EXHAUSTED`), only after the CLI failed. A plain rate limit or Google's own capacity error is not counted.
- It keeps `{provider, until}` in `hq-usage.json` on this Mac and shows it in the menu, for example "Claude Code · out of tokens until 18:30". Without a reset time it waits an hour, then lets the next start find out. A passing Verify clears it.
- **Planning** leaves out subscriptions that are out of tokens, uses another verified planner if the chosen one is out, and names the subscriptions it planned around in the plan. If no two subscriptions are left for a hard task, the job fails with `subscriptions_exhausted`. An open model, local or cloud, never stands in for a hard task. If every subscription is out, the Mac stops claiming jobs until one resets.
- **During a run**, or after approval and before the run, the task stops and the job fails with `provider_exhausted`. HQ gets one event, `provider_exhausted`, with the provider and the reset time only. The builder is never switched after approval: queue the job again for a new plan and new approvals.

## Gemini on this Mac

Inspected against `@google/gemini-cli` 0.74.1. The app's settings and flags are in `gemini.mjs`.

- **Separate settings.** Every Gemini start sets `GEMINI_CLI_HOME=~/.gemini-threadflo-hq`, so Gemini's settings, policies, extensions, memory files, history and trusted folders live there and your own `~/.gemini` is not read. The app writes two files there before each start: `hq-<role>.json`, loaded as Gemini's system settings file (`GEMINI_CLI_SYSTEM_SETTINGS_PATH`, which overrides user and project settings), and `hq-<role>.toml`, an admin policy (`--admin-policy`). Roles: `build`, `read` (reviews and planning) and `check` (Verify).
- **Sign-in.** The app never reads or copies a Google credential. Gemini keeps its "Sign in with Google" token in the macOS login keychain, which does not depend on `GEMINI_CLI_HOME`, so your existing sign-in normally works. If Gemini cannot use the keychain it falls back to an encrypted file inside `~/.gemini-threadflo-hq`, and **Verify Gemini on Mac** reports a sign-in problem: run `GEMINI_CLI_HOME="$HOME/.gemini-threadflo-hq" gemini` once, choose Sign in with Google, then `/quit`. API keys are not passed (`GEMINI_API_KEY` and Google Cloud variables are not in the app's environment) and the settings require `oauth-personal`.
- **Tools.** Built-in tools are limited to `read_file`, `list_directory`, `glob` and `grep_search`, plus `replace` and `write_file` for a builder (`tools.core`). The admin policy denies every tool (`*`) and then allows only those, and edits only in `auto_edit` mode, where Gemini's own check keeps edits inside the workspace. No shell, web fetch or search, MCP (`admin.mcp.enabled: false`, no servers), extensions (`--extensions none`, `admin.extensions.enabled: false`), skills, hooks, subagents, memory, to-dos or checkpoints. Gemini also refuses edits to build files such as `package.json` without a person, so a Gemini builder cannot change them.
- **Sandbox.** `--sandbox` with `GEMINI_SANDBOX=sandbox-exec` and the Seatbelt profile `permissive-open`: writes only to the clone, temporary and cache folders, and Gemini's credential files cannot be read. The whole CLI runs inside it, including its own calls to Google, so **no built-in profile can block the network without blocking Gemini itself** (the `-proxied` profiles allow only a local proxy). Network access is removed at the tool level instead: no tool that can reach the network is registered or allowed. The stricter `restrictive-open` and `strict-open` profiles do not allow the keychain, which the Google sign-in needs.
- **Off.** Telemetry (`telemetry.enabled: false`, `GEMINI_TELEMETRY_ENABLED=false`), usage statistics, automatic updates, IDE integration, the browser for sign-in (`NO_BROWSER`), YOLO mode and "always allow".
- **Prompts.** A builder's, reviewer's or planner's request is a file in the clone (`HQ-request-<random>.txt`), removed when Gemini exits, like Cursor's. The only flag text is fixed: "Read HQ-request-….txt in this workspace…". Verify sends its synthetic question on stdin.
- **A Mac-wide policy.** If `/Library/Application Support/GeminiCli/policies` holds `.toml` files, Gemini ignores the app's admin policy, so the app refuses to use Gemini there.
- **Check on a real Mac before relying on it:** that Verify passes with your existing sign-in, that a build edits files in the clone, and that a planning start on Gemini answers. None of this ran here: the tests use simulated CLIs.

## What it will not do

- Run anything on a "Cancel", a closed dialog, or 30 minutes without an answer. The job is reported failed with `mac_declined`.
- Run a plan whose digest differs from the one HQ approved.
- Start work from a standing allowance. "Allow V2 handoffs", "Allow one V3 session…", "Allow one V4 batch…" and the agent pickup toggles are removed.
- Push, merge or deploy. Clones have no remote.
- Send patch text to HQ.
- Repeat a run that was interrupted.

## Still there, and local

- **Review V5 objective from clipboard…** and **Preview V5 drill…**
- **Continue saved batch…** and **Review saved patches only…**
- **Verify** for each agent, including **Verify Gemini on Mac**, **Verify Local on Mac** (Ollama answers on 127.0.0.1, the model is pulled, one synthetic question through Codex on that model, read only, in an empty temporary folder) and **Verify Cloud on Mac** (a key in the keychain, one synthetic question through Codex to the cloud service). The check is recorded on this Mac.

## Switched off

Continuous discovery, the work queue, loops, release candidates, the planner and private sync needed the retired site. They are off behind `SITE_FEATURES` in `site.mjs` and `siteFeatures` in `main.swift`, and their menu items are not shown. The read-only checks above take the place of the scan, loops and releases features.

## Tests

- `npm run test:hq-mac` (repository root): the worker queue tests, the planning step, judge jobs (`judge.mjs`: two read-only judges and the verdict rules), steward jobs (`steward.mjs`: the four read-only checks, with this repository's own check code in a fixture checkout and a simulated `gh`), Gemini's settings and argv, the local model, the cloud model and its key, difficulty, out-of-tokens handling and the usage summary, with simulated CLIs, a simulated Ollama and a simulated cloud service on loopback. Offline, no real CLIs.
- `npm run test:hq-mac:bundled`: every test in this folder. The app's own tests need the check engine: run `bash hq-mac/build-engine.sh` on a Mac first.
