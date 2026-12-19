# Threadflo HQ for Mac, in this repository

This folder is the founders' menu-bar app, Threadflo HQ 9.0.0, changed to work with the HQ worker queue in this repository (`docs/architecture/hq-shared-worker.md`). The first commit that added this folder is the app exactly as received, so `git log -- hq-mac` shows every change since.

`README.md`, `VERIFICATION.md` and `VERIFICATION-5.1.md` are the original 9.0.0 documents. Where they describe site pickup, V2, V3 or V4 requests, private sync, operations or loops, this file is right and they are out of date.

**Not yet built.** `main.swift` was edited without a Swift compiler and `install.sh` has not been run. Expect to fix build errors on the first install. The Node modules are tested (`npm run test:hq-mac` at the repository root).

## What changed

- The app talks to one server: the HQ address you give `install.sh`. The ChatGPT-hosted site, the hidden browser window and its sign-in are gone.
- HQ work arrives only from the worker queue, one job at a time.
- A job runs only after both approvals: a founder approves the exact plan in HQ, and a person confirms the same plan, by digest, on this Mac.
- The device key is in the macOS keychain. The Node process never sees the key or an access token.
- Patches stay on this Mac under `~/Threadflo-HQ-sessions/`. HQ gets digests and a receipt.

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
5. Verify every agent you chose: **Verify Codex on Mac**, **Verify Claude Code**, **Verify Gemini on Mac**. Each runs one small synthetic check, once a day at most.
6. Choose **Accept HQ jobs on this Mac**.

To stop taking jobs, choose **Pause HQ jobs**. To remove the key, choose **Forget this Mac's enrolment…** and revoke the Mac in HQ.

## What the app does with a job

1. It claims one job and builds a plan from it. A V5 objective is planned from committed files with no agent. A prose goal is planned by one read-only agent start (see below).
2. It sends the plan to HQ and waits. The wait can last hours and survives sleep.
3. When a founder has approved the plan in HQ, the Mac shows the plan, the files, the limits and the plan digest. Check that the digest matches the one in HQ, then choose **Run approved plan** or **Cancel**.
4. It runs the plan with the agents the plan names, in throwaway clones, for 45 minutes at most.
5. It reports the result to HQ and keeps the patches on this Mac.

## What it can run today

A job must be pinned to the commit installed on this Mac, with components the HQ session covers.

- **A V5 objective**, the same text you would paste into **Review V5 objective from clipboard…**, is used as it is.
- **A prose goal**, which is what HQ creates today, is planned on this Mac first. One read-only agent (the planner chosen under HQ job agents, Codex by default; never Cursor) reads a fresh clone of that commit, with no remote, for up to 10 minutes, and proposes a V5 objective for the pinned components. The proposal must pass the same rules as a pasted objective and a private-text screen, or the job fails with `plan_rejected` (never retried). HQ then shows "Planned on <this Mac> by <agent> from the prose goal" with the prose and the exact objective, and a founder approves that. This Mac keeps the objective text in `worker-job.json` and, after the approval, rebuilds the plan from it without planning again. A different Mac, or this Mac after a reinstall, cannot run it: the job fails with `plan_unavailable`. Queue it again to plan afresh.
- Text in a retired `HQ V2`/`V3`/`V4` format is refused with `packet_unsupported`.

## HQ job agents

Under **HQ job agents** a person chooses, on this Mac only:

- **Build and review, in turn**: Claude Code and Codex (default), Claude Code, Codex and Gemini, Gemini and Codex, or Gemini and Claude Code. Task 1 is built by the first and reviewed by the second, task 2 by the second and reviewed by the next, and so on. A reviewer is never the builder. Cursor still only reviews and is not offered here.
- **Plan prose goals with**: Codex, Claude Code or Gemini, all read only.

The plan names the builder and reviewer of every task, so a founder sees them in HQ and the Mac dialog shows them again. The choice can change only while HQ jobs are paused and no job is held or waiting for approval. HQ cannot change it. Every agent chosen must pass its Verify check before this Mac claims jobs.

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
- **Verify** for each agent, including **Verify Gemini on Mac**. The check is recorded on this Mac.

## Switched off

Continuous discovery, the work queue, loops, release candidates, the planner and private sync needed the retired site. They are off behind `SITE_FEATURES` in `site.mjs` and `siteFeatures` in `main.swift`, and their menu items are not shown.

## Tests

- `npm run test:hq-mac` (repository root): the worker queue tests, the planning step, and Gemini's settings and argv with simulated CLIs. Offline, no real CLIs.
- `npm run test:hq-mac:bundled`: every test in this folder. The app's own tests need the check engine: run `bash hq-mac/build-engine.sh` on a Mac first.
