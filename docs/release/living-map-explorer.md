# Living Map · Merchant journeys

Open `/internal/control-room/map` in an authenticated Control Room. Choose any module or step to open its brief on the right. The selected path stays visible. On a phone the brief fills the screen. **Back to map** returns to the same branch. Use **Tools → Component index** for the technical explorer. The product goal is available from **Threadflo** in the map or from **Overview**.

[Editable sidebar](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=116-1677) · [Desktop prototype](https://www.figma.com/proto/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=116-1677&starting-point-node-id=116%3A1677) · [Phone prototype](https://www.figma.com/proto/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=116-3440&starting-point-node-id=116%3A3440) · [Original map](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=107-153)

Page 10 adds 29 frames for the Purchase brief and its interactions. The prototype includes illustrative content. The authenticated workspace supplies the actual discussions, goal revisions and ratings. Page 09 preserves the earlier explorer.

## Founder work queue

Open **Overview → Work queue** to filter by pending review, assignment, active session, open note, engineering work or evidence change. Counts refer to distinct components. A single finding can relate to several components. The engineering panel uses the existing recent-goal window and identifies incomplete coverage. A missing connection is displayed separately from an empty result.

**Current work** in a brief links to the most recent assigned session (or newest active session), an outstanding decision, notes, related goals and changed direct PRs. Use the full inbox for other requests. A changed PR or stale or failing verification hides only the editorial score suggestion. It never changes the approved assessment. GitHub checks refresh source information. An operator still has to repeat the actual workflow test.

1. Choose **Find the invoice → Prepare session from audit**. Review the proposed objective, original evidence and completion criteria. A draft sends no commands.
2. Include only notes you want to share. They are live links. Changed or closed notes require a fresh selection before saving.
3. Keep the session unassigned or choose an eligible agent. Saving makes the selected agent a participant with its existing scoped permissions. No agent process, external message, code change, approval, or deployment starts.
4. Open **Manage assignment** to reassign or remove that participant. A replacement can see the session history and linked notes. Remove the assignment before expanding the component scope.
5. Record results and submit a decision through the existing session. Engineering handoff and plan approval remain separate founder actions.

The assignment menu uses the existing local scoped-client configuration. One valid grant must cover reading and writing the exact component. Session-specific grants are available only in their designated session. An expired assignment remains visible for review. The workspace response includes eligible identifiers only for signed-in founders. Operator-only access cannot read the queue. Session membership is applied before aggregating activity. Component notes keep their existing shared founder policy.

While visible, Overview and open briefs refresh the workspace once a minute and after saving a component note. The GitHub interval is separate. An access change clears the current snapshot. Sessions keep their version checks and do not overwrite open edits in the background.

## Read a component brief

- Start with the goal and the next check. Expand the score for the rationale, evidence, criteria and rating guide. Only the founder-approved score fills the meter.
- In **Overview → Architecture review**, filter by area or type and search for an outcome. Open a component and expand its audit for [evidence and proposed tasks](living-map-evidence.md). Reference reviews use existing criteria. Supplier-order proposals stay decision-only. **Copy task** copies the instructions and links. It never starts a session or approves a change.
- Select a design to open its gallery and follow **Open in Figma** to the exact node. The gallery links to 99 distinct frames. The operator-only atlas endpoint resizes 97 existing reference PNGs after checking their registry hashes. Barcode scanning and Vision architecture link directly to Figma. A missing or changed export leaves the original link available.
- Check the date beside **Pull requests**. Select a title to inspect the change on GitHub. **Related pull requests** come from the closest parent with a review. A possible link needs someone to check whether it belongs to this component.
- Add a note, or expand earlier notes to edit an observation. Open **Related work & sources** for child steps, cross-links, source files and the full inspector. **Sessions & decisions** leads back to the original discussions.
- Use **Start session** to set a goal. **Include notes** starts empty and lists open observations among the newest 50 for this exact component. Selected notes remain visible to participants after later edits. If a selected note changes before the session is saved, reload the notes and select again. The session view includes the next check, applicable design frames within scope and direct pull requests. It preserves the existing founder approval and handoff rules.

## Navigate the product

| Section | What to look for |
| --- | --- |
| Overview | Pending approvals, engineering reviews and active threads. Select a request to inspect its original wording in the source session. |
| Modules | Purchase, Production, Sales, More and Bridge. Bridge is marked unfinished. |
| Agents | WhatsApp links to production work as a workflow. Agent entries lead to the work they support. |
| Technologies | Invoice capture, barcode scanning and vision models. Follow a link to the same underlying task staff perform. |

1. Start with **Purchase → New purchase → Receive stock**. Follow [the exact merchant frame](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2873-92665) and the GitHub source. The Brain chapter number identifies the relevant internal reference. The example asks what happens when the invoice lists 30 pieces but only 28 arrive. The evidence note identifies what still needs a check.
2. Return to **Purchase** and choose **Purchase return**. For more detail, open **Tools → Component index → Purchase → Purchase Returns → Return from two locations**. The proposed Purchase Orders work also remains in that index.
3. Follow **Production → Jobs** and **Technologies → Barcode scanning → Jobs**. Both open the same task. Each component keeps its own session permissions and notes. Access to an ancestor never grants write access to a child.
4. In **More**, open Records, Masters, Inventory & locations or Connections. Choose a branch to reveal its next level. The map shows the siblings at the current level, so a new depth does not add a permanent column.
5. Start a session from a component to discuss its goal or propose an assessment. Use **Overview** to review submissions. The [discussion guide](living-map-capture.md) explains how to opt in to scoped capture. Each confirmed decision enters the review queue. Only a founder can approve it.

## Review GitHub changes

[Desktop overview](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=122-7520) · [Phone overview](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=122-7660) · [Purchase brief](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=121-8031)

Open **Overview → GitHub changes**. Changes to a directly linked PR's status or revision appear first. Choose a component under a PR to inspect its brief. **Recheck evidence** means someone should repeat the relevant check against that revision. A parent change does not mark every child for review. No GitHub activity changes a score, a decision or a handoff.

The [saved review](../../lib/living-map/github-baseline.json) from 12 December 2026 includes 31 linked pull requests. The follow-up updated #115 and added #124, #126 and #127. The other pins retain their earlier reviewed revisions. Discovery also examined the 20 most recently updated pull requests, up to 100 files each. Seven file lists were partial. A path must uniquely match a registered source file. If no path matches, a branch based on one open or draft PR in the same repository can suggest a follow-up to one component. For example, [#120](https://github.com/Mady356/threadflo/pull/120) builds on [#119](https://github.com/Mady356/threadflo/pull/119). Its Storefront link remains a suggestion. Discovery can miss changes outside that window.

For automatic checks, supply an optional server-only `THREADFLO_MAP_GITHUB_TOKEN` with read access to pull requests for this repository. Keep it separate from publishing credentials. Only authenticated operators can request the feed. The app checks when Overview or a brief opens, when the tab becomes visible and every five minutes while visible. The server shares results within a process for five minutes. Manual refresh respects a one-minute cooldown and GitHub rate limits.

**Snapshot** means automatic checks are off. **Stale** preserves the last successful result after a failed check. **Offline** shows the saved review if no recent result is available. Expand the counts for coverage and the check time. After reviewing a change, update the [component links](../../lib/living-map/journey-links.ts) and corresponding saved revisions together, then run `npm run test:atlas`. Only explicitly linked PRs enter the tracked set.

## Review scope

The [journey registry](../../lib/living-map/journeys.ts) has 68 entries. Agents and Technologies are directories. The other 66 entries have unique component IDs, including the product goal. The underlying registry preserves the earlier 85 goal texts and adds 28 components. There are 55 primary merchant design references across 47 distinct frames. A shared frame may apply to more than one journey. Unlinked items need design review.

The [evidence review](living-map-evidence.md) covers 66 journeys with 59 advisory scores and seven withheld. Two directories have no scores. Another 44 reference reviews and three owner decisions bring the searchable total to 113 components. Expand the rating to see the assessment goal and criteria. A proposed journey description and the registered wording may differ. The app suppresses the historical suggestion once the founder approves a goal revision or publishes an assessment.

## What the score means

Each score answers how close this exact component is to its agreed goal. A reviewer uses the criteria and linked evidence to propose a score. The founder approves a specific revision. The published value remains unchanged while a replacement is pending. A goal change requires a fresh assessment. A handoff keeps its pinned revision.

| Score | Meaning |
| --- | --- |
| Not rated | No published assessment for this goal |
| 1 | The outcome is defined and most work lies ahead |
| 2 | A limited example works with major gaps |
| 3 | The core path works under known conditions |
| 4 | Intended use is proven with specific gaps |
| 5 | Current evidence meets every agreed criterion |

The score never averages children or derives from a count of passing tests. A runnable feature, a deployed feature and a founder-approved assessment are different claims. The 109 registered goals are starting wording from the registry. Their presence does not imply founder approval. Four more goals are proposals.

## Source and evidence

The review base is [the founder staging candidate](https://github.com/Mady356/threadflo/commit/dab365e510e003792f8e2c82ec5155ea187d8793). Definitions and references are in [the component graph](../../lib/living-map/graph.ts) and [the navigation and goal registry](../../lib/living-map/atlas.ts). The app exposes a restricted projection of the [historical design register](../implementation/2026-11-27-v3/parity/state-registry.json). It omits fixture URLs, free-form review notes and raw capture metadata.

The branch covers 113 components, 193 relationships, 223 distinct evidence paths and 244 page files. Of the pages, 149 are direct, 67 redirect and 28 lead to unavailable screens. Only 44 direct page patterns match a historical capture path. The index includes 291 API handlers and three other handlers. The 595 screen states and 706 app captures are from the November review. Every screen has a component association through a selected frame or a design family. Production readiness was unassessed for 527 and unverified for 68. Retest workflows on the intended release before making readiness claims.

## Keeping the map current

- Run `npm run audit:atlas` in a complete checkout, or append `-- --details` for per-route and per-state results. A shallow checkout can report unknown changes since the source baseline.
- When adding or removing routes, stage the intended routes and run `npm run audit:atlas -- --write-routes`. Review the path manifest before committing. Add a stable graph ID and one navigation parent for each new capability. Curate the matching frames and evidence. Audit failures flag missing coverage for review.
- Run `npm run test:atlas`. The existing fast checks include the audit and focused suites. The scoped tests use disposable data. The founder browser suite includes a read-only Purchase walkthrough in its visual run.
- Follow [the discussion guide](living-map-capture.md) to opt a session into capture. The installed hosted HQ connector has read tools only. No background service collects unrelated conversations. The copyable prompt in an active writable session carries its exact IDs and no credentials.

## Release boundary

The review branch disables automatic Vercel deployment for itself. Before releasing, identify the authenticated HQ deployment source, run the full application checks, then exercise sign-in, scoped access, a real conversation and a founder approval in an isolated review environment. Keep merchant data and the live Brain separate.
