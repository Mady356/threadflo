# Plans a coding agent works through

**The usual way: HQ.** Press **Work → Plans → Build the next part**, approve the steps, and confirm on the Mac. One draft pull request comes back. The rest of this page is for doing it by hand.

A plan is a list of small steps with the rules, the files a step may change and the checks it must pass. The agent writes and commits; `scripts/plans/loop.mjs` runs the checks and ticks the step. It never pushes, merges or deploys, and it stops at every FOUNDER line.

Start each milestone from the latest `main`:

```sh
git fetch origin && git switch -c hq-sales-m1 origin/main && npm ci
```

**In the app (Cursor / Grok Build).** Open the folder, start an agent and paste:

> Work through `docs/plans/hq-sales.md`. Do the first unticked step only: write it with its tests and commit it. Then run `node scripts/plans/loop.mjs docs/plans/hq-sales.md --check`. If it does not pass, fix the cause and run it again; after three failures stop and tell me. If it passes, go on to the next step. Stop at a FOUNDER line. Never edit the plan yourself, push, merge, deploy, run SQL or read `.env` files.

**In a terminal, on its own.** Everything after `--` is the agent's command, and the prompt is added at the end:

```sh
node scripts/plans/loop.mjs docs/plans/hq-sales.md --rounds 6 -- agent -p
```

The agent needs permission to edit files and commit without asking. The option for that differs between versions, so check `agent --help` first. With it on, the agent can run any command on that Mac: use a separate clone with no `.env` files.

At a FOUNDER line: open the pull request, do what the line says, then change its `[ ]` to `[x]` and commit that.

The plans: [HQ Sales](hq-sales.md).
