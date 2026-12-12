# Living Map explorer

The Control Room now opens a short description, goal, subcomponents, evidence and next check from every card. **Open inspector** leads back to the existing work and evidence views. A child has its own notes, reviews and session permissions. A parent never grants write access by association.

## Try Purchase

1. Open [the desktop prototype](https://www.figma.com/proto/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=103-302) or [the phone prototype](https://www.figma.com/proto/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=103-440). The editable [Purchase frame](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W/Threadflo?node-id=101-112) and companion frames are on page 09. The prototype demonstrates selected navigation paths. The application handles saved work.
2. In an authorized founder fixture on this revision, open `/internal/control-room/map`. Select **Purchase → Purchase Returns → Return from two locations**. Compare selection, review and confirmation with the linked merchant frames. Check the stock in both locations and the supplier balance after a retry.
3. Open **History** from that page. It starts with the selected step. **All activity** clears the filter. Check that browser Back returns to the same step.
4. Return to **Purchase Orders**. This is a proposal. Notes and decision drafts are available. A rating requires a registered goal. Ordering 30 pieces and receiving 28 is a discussion example.
5. Open **Overview** for the product goal, or **Audit** for gaps, source routes, and the historical screen review. Open **Designs** to search by state, area or Figma node ID.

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

The score never averages children or derives from a count of passing tests. A runnable feature, a deployed feature and a founder-approved assessment are different claims. The 81 registered goals are starting wording from the registry. Their presence does not imply founder approval. Four more goals are proposals.

## Source and evidence

The review base is [the founder staging candidate](https://github.com/Mady356/threadflo/commit/dab365e510e003792f8e2c82ec5155ea187d8793). Definitions and references are in [the component graph](../../lib/living-map/graph.ts) and [the navigation and goal registry](../../lib/living-map/atlas.ts). The app exposes a restricted projection of the [historical design register](../implementation/2026-11-27-v3/parity/state-registry.json). It omits fixture URLs, free-form review notes and raw capture metadata.

The branch covers 85 components, 157 relationships, 168 distinct evidence paths and 244 page files. Of the pages, 149 are direct, 67 redirect and 28 lead to unavailable screens. Only 44 direct page patterns match a historical capture path. The index includes 291 API handlers and three other handlers. The 595 screen states and 706 app captures are from the November review. Every screen has a component association through a selected frame or a design family. Production readiness was unassessed for 527 and unverified for 68. Retest workflows on the intended release before making readiness claims.

## Keeping the map current

- Run `npm run audit:atlas` in a complete checkout, or append `-- --details` for per-route and per-state results. A shallow checkout can report unknown changes since the source baseline.
- When adding or removing routes, stage the intended routes and run `npm run audit:atlas -- --write-routes`. Review the path manifest before committing. Add a stable graph ID and one navigation parent for each new capability. Curate the matching frames and evidence. Audit failures flag missing coverage for review.
- Run `npm run test:atlas`. The existing fast checks include the audit and focused suites. The scoped tests use disposable data. The founder browser suite includes a read-only Purchase walkthrough in its visual run.
- Follow [the discussion guide](living-map-capture.md) to opt a session into capture. The installed hosted HQ connector has read tools only. No background service collects unrelated conversations. The copyable prompt in an active writable session carries its exact IDs and no credentials.

## Release boundary

The review branch disables automatic Vercel deployment for itself. Before releasing, identify the authenticated HQ deployment source, run the full application checks, then exercise sign-in, scoped access, a real conversation and a founder approval in an isolated review environment. Keep merchant data and the live Brain separate.
