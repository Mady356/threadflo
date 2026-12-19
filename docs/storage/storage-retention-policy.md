# Local storage retention policy (proposal)

Status: proposed, 2026-12-12; reviewed 2026-12-12 (see "Review notes" at the end).
Nothing here runs automatically, and no scheduled deletion is enabled or proposed. Every cleanup below
is a dry run first (`npm run storage:audit`), and a person approves anything that
deletes. The numbers are defaults; change them in `.storage-policy.json` once that
file is adopted.

## Goal

Keep **at least 40 GiB free** on the development Mac without losing work.

| Free space | State | What happens |
|---|---|---|
| ≥ 50 GiB | healthy | nothing |
| 40–50 GiB | watch | weekly audit report shows the top 10 consumers |
| 25–40 GiB | warn | warning at agent session start; suggest the "safe" tier below |
| 15–25 GiB | low | agents must not start new worktrees, local Supabase stacks or production builds until space is recovered |
| < 15 GiB | critical | stop builds and installs; run the safe tier, then ask about the approval tier |

## Retention by artifact

"Idle" means no file written, no open file and no process with its working
directory inside, for the stated period. It is measured by the audit tool, not
by folder age.

| Artifact | Keep while | Remove after | Tier | How it is restored |
|---|---|---|---|---|
| `.next*` build output in an **inactive** worktree | worktree active | idle 3 days | safe | `next build` / `next dev` |
| `.next*` in the main checkout | always one `.next` | extra `.next-*` idle 3 days | safe | rebuild |
| `.next*` used by a start script or acceptance fixture (`NEXT_DIST_DIR=` in a tracked or proof script) | referenced | never automatically | approval | rebuild, but breaks the fixture until then |
| Test output (`test-results`, `playwright-report`) with no media | — | idle 7 days | safe | rerun tests |
| Test output with screenshots, videos or traces | — | never automatically | approval (evidence) | not reproducible |
| `node_modules` in a merged, clean, pushed worktree that nothing links to and that matches its lockfile | worktree active | idle 7 days | safe | `npm ci` |
| `node_modules` in the main checkout or one other checkouts symlink to | always | never | protected | — |
| Completed agent worktree (merged, clean, no unpushed commits, no local-only files) | open PR or active agent | 14 days after merge | approval | `git worktree add` from the branch |
| Worktree with unpushed commits, local-only files or an open PR | always | never | protected | — |
| Prunable worktree registrations (folder gone) | — | 7 days | approval (metadata only) | — |
| Temporary Postgres / Supabase data dirs in `$TMPDIR` | harness running | 3 days after the harness exits | approval | rerun the harness |
| Local Supabase Docker volumes per project id | project's worktree exists | 14 days after the worktree is removed | approval | `supabase start` + seed; loses local data |
| Docker build cache | — | keep ≤ 10 GiB, entries unused 14 days | approval (`docker builder prune --filter until=336h`) | rebuild |
| Docker images | used by a container or a rollback release | unused 30 days and not pinned by a release | approval | `docker pull` |
| Docker volumes | always | never automatically | approval | not reproducible |
| npm download cache (`~/.npm/_cacache`) | — | above 3 GiB | approval (`npm cache clean --force`) | re-download |
| `~/.npm/_npx` | always | never (running MCP servers use it) | protected | — |
| pip / go-build / Homebrew caches | — | above 2 GiB each | approval (tool's own clean command) | re-download |
| Playwright browser caches | current revision | older revisions | approval (`npx playwright uninstall` for old revisions) | `npx playwright install` |
| Vision models, weights, datasets, benchmark caches, inference results | always | never automatically | protected | not reproducible without GPU reruns |
| Research release builds (`.research-local/web/<commit>`) | current + 1 rollback | older releases, by approval | approval | rebuild the release |
| Installers in `~/Downloads` matching an installed version | — | 30 days after install | approval | re-download |
| Codex visualization session checkouts | session referenced by open work | build output and dependencies only, idle 7 days | safe for build output; approval for the rest | rebuild |

**Tiers:** *safe* means the audit tool may quarantine or clean once a person runs it
with `--yes`. *Approval* means it is listed with its size and a person decides.
*Protected* means it is never offered.

## Monitoring

1. `npm run storage:audit -- --home-caches` weekly, report only.
2. A session-start check (hook or script) that prints free space and the state
   from the threshold table. Proposed, not installed.
3. Agents that create worktrees or local databases record them in
   `.storage-protect` while active and remove the entry when done, so cleanup
   never races an agent.
4. After a cleanup, compare `git worktree list`, refs and stash against a
   snapshot taken before; any difference must be explained by an active agent.

## Docker specifics

- Docker Desktop's disk image grows but does not shrink by itself. Reclaiming
  space inside Docker frees blocks in the sparse file; Docker Desktop then
  returns them to macOS (check the allocated size with `du`, not `ls`).
- **Do not reduce Docker Desktop's maximum disk image size** as a cleanup step.
  Shrinking the limit below the current image can recreate the disk image and
  delete every image, container and volume in it, including local Supabase
  databases. Only consider it after verified backups of every volume, and only
  with the founder's explicit approval. (Withdrawn from the 12 Dec proposal.)
- One Supabase stack per active worktree. Stop stacks with `supabase stop`
  (keeps data) when a task finishes; `supabase stop --no-backup` only with approval.

## Review notes (12 Dec, storage safety V2)

Changes and cautions after reviewing this proposal against the audit tool:

1. **Docker disk image cap withdrawn** (above). It is the only item here that could
   destroy unique data (Docker volumes) in one step.
2. **"Remove after" means "offered for review after"**. No timer deletes anything.
   The audit tool only reports, and `--apply --yes` only moves entries into
   `.storage-quarantine/`; emptying a quarantine folder is a manual step.
3. **"Safe" tier depends on complete checks.** An entry is offered for quarantine
   only when process inspection (lsof) completed cleanly, the symlink scan completed,
   and the entry and its worktree are unchanged since the plan. On a Mac where
   `lsof` exits non-zero, nothing is offered: that is intended. Run the audit when
   dev servers and agents are stopped.
4. **Tool cache rows** (`npm cache clean`, `docker builder prune`, Playwright
   uninstall) delete through each tool's own command, not through the audit tool.
   Treat them as approval tier until someone has checked that no running agent or
   MCP server is using them.
5. **Agent worktrees** are never removed by tooling. The health report lists
   merged, clean, idle worktrees; removing one stays a person's decision.
6. **Test diagnostics** kept by `scripts/lib/temp-workspace.mjs` after a failed run
   live in `.test-diagnostics/` and are protected; review and delete by hand.
7. Thresholds (40 GiB target) are used by `npm run storage:audit -- --health`, which
   projects days until 40 GiB and 15 GiB free. The projection is an upper bound
   unless `--record <file>` has been run at least twice, an hour or more apart.
