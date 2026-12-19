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

You need macOS 14 or newer, Node.js 22.13 or newer, Apple's Command Line Tools, a clone of `Mady356/threadflo` on the branch you want to work from, and the Claude Code and Codex CLIs signed in (`bash hq-mac/setup.sh` sets up the separate Claude profile, as before).

1. In Terminal, from your checkout: `bash hq-mac/install.sh https://your-hq-address`
   Leave the address out to be asked for it. With no address the app installs but shows "Not enrolled".
2. The HQ menu appears in the menu bar.

## Enrol this Mac

1. In HQ, create a one-time code for a new Mac. It works once and expires after 10 minutes.
2. In the HQ menu choose **Enrol this Mac…**, enter the code and a name.
3. The menu shows "Enrolled · your-hq-address".
4. Choose **Verify Codex on Mac** and **Verify Claude Code**. Each runs one small synthetic check.
5. Choose **Accept HQ jobs on this Mac**.

To stop taking jobs, choose **Pause HQ jobs**. To remove the key, choose **Forget this Mac's enrolment…** and revoke the Mac in HQ.

## What the app does with a job

1. It claims one job and builds a plan from it. Planning reads committed files and starts no agent.
2. It sends the plan to HQ and waits. The wait can last hours and survives sleep.
3. When a founder has approved the plan in HQ, the Mac shows the plan, the files, the limits and the plan digest. Check that the digest matches the one in HQ, then choose **Run approved plan** or **Cancel**.
4. It runs the plan with Claude Code and Codex in throwaway clones, for 45 minutes at most.
5. It reports the result to HQ and keeps the patches on this Mac.

## What it can run today

A job runs only if its objective is a V5 objective, the same text you would paste into **Review V5 objective from clipboard…**, pinned to the commit installed on this Mac, with components the HQ session covers. A job whose objective is ordinary prose is reported back as failed with `packet_unsupported`. HQ creates prose handoffs today, so those do not run yet.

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
- **Verify** for each agent. The check is recorded on this Mac.

## Switched off

Continuous discovery, the work queue, loops, release candidates, the planner and private sync needed the retired site. They are off behind `SITE_FEATURES` in `site.mjs` and `siteFeatures` in `main.swift`, and their menu items are not shown.

## Tests

- `npm run test:hq-mac` (repository root): the worker queue tests. Offline, no real CLIs.
- `npm run test:hq-mac:bundled`: every test in this folder. The app's own tests need the check engine: run `bash hq-mac/build-engine.sh` on a Mac first.
