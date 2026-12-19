# Living Map and Control Room Frontend V1

The review branch starts at PR #74’s verified head `b72f3e63df6af9d05fa9b7e64cf9c8229dc53820`. The navigation retry regression is isolated at `12592b4d9b141282d52f06b4b9bf101b2511d423`. The recovered application source under test is `06e00d4ba68052a7c6f48ccf20eff2904f16674b`.

The approved [Map](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=34-348), [Notes and decisions](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=34-463), [Scoped sessions](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=34-545), [Improvements](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=34-636), [History](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=34-717) and [Compact](https://www.figma.com/design/ma4D4N0ZqiLaChtxI3g50W?node-id=34-790) frames guide the navigation, Manrope typography, palette, map layout and inspector. The live pages replace sample statuses and tasks with actual records. Map and List search and the additional inspector tabs plug into the same layout. The scoped-session screen is represented by a context preview and links into supported goal intakes. [Brain MAP-001](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit#heading=h.6jwna11af462)

## Run locally

Use the existing [Engineering V1 local configuration](../engineering-v1/README.md#run-locally) with a local auth fixture or approved local Supabase, the private ledger directory, operator IDs and a distinct founder allowlist. In an independent verification checkout, use a dedicated copy of the ledger. An empty ledger supports the Map, evidence and notes without engineering history.

```sh
export SATVASEEKR_APP_ENV=development
export THREADFLO_ENGINEERING_ORIGIN=http://127.0.0.1:3710
export THREADFLO_ENGINEERING_STATE_DIR=/absolute/path/to/private/engineering-state
export THREADFLO_OPERATOR_USER_IDS=LOCAL_OPERATOR_UUID
export THREADFLO_ENGINEERING_FOUNDER_IDS=LOCAL_OPERATOR_UUID
npm run dev -- --hostname 127.0.0.1 --port 3710
```

Sign in locally and open [Control Room → Living Map](http://127.0.0.1:3710/internal/control-room/map). Notes, verification and history reads work with the supervisor offline. A founder can open an existing goal and use **Back to component**. The Work tab links a registered finding or investigation into its existing intake. An unsupported origin uses the existing handoff, where available. Discovery, code writing, verification and delivery continue to require the existing separate approvals and supervisor setup. Session preview does not start discovery.

## Resources and evidence

- `GET /api/internal/living-map/workspace` returns schema v1 with the versioned registry and exact relationship edges, component capability evidence, accessible work history, and approved Brain references. The operator role reads repository evidence. The separate local founder role governs private goal and note access. The recent projection shows up to 35 linked goals. Older work remains reachable from its originating record.
- `GET /api/internal/living-map/notes?component=ID` lists the 50 newest notes, with `more` indicating additional records. Add `id=UUID` and an optional `before=VERSION` cursor to read edit history in pages. A note carries its creator, latest author, timestamps, stable IDs, current text, status, links and version.
- `POST /api/internal/living-map/notes` accepts `{ id, component, expectedVersion, text, status, links }` from a same-origin authenticated local founder. Use version `0` for a new note. Versions advance transactionally. On `409 note_conflict`, read the returned current version and review the conflicting draft before submitting again. The server validates registry IDs and related finding and goal links. Resolved and archived notes keep their versions. The ledger remains local SQLite.
- `assembleComponentSession` returns `schemaVersion`, `sessionId`, `goal`, `componentIds`, `knowledgeRead`, `knowledgeWrite`, `executionAuthority`, `pinned`, `linkedWork` and `budget`. The preview pins the selected source, recorded evidence revisions and reviewed Brain reference. It includes a component-note write scope only from the founder context and leaves execution authority empty. The preview is descriptive. A future connector must authenticate its principal and enforce the server-side resource permissions separately.

The source registry provides 60 nodes and 132 relationships. Implementation describes the registered code. Verification lists each check’s source revision, method, scope and path freshness. Missing or unprovable history remains insufficient. Deployment lists explicit recorded revisions and environments. Operational coverage is available through a manual read of the established bounded metric endpoint. The Map and History reuse the saved goal and integration records, including checks on `7b769f5abd714ea856daae68a0a75fa424bd1d6b`. Their presence establishes no new deployment or business outcome.

MAP-001 is the read-only approved decision reference included in this version. Component-specific decision histories, proposed or superseded records outside that curated reference, and synchronization with the Brain require an authoritative connector. Of the 60 registry nodes, 31 have direct engineering capability mappings, 29 have no revision-bound verification record, and three have recorded deployment evidence. Production has no executable origin in the current policy. Missing observations or unavailable sources remain visible in the inspector. Scoped sessions, connector authentication, and maintenance agents remain future work.

## Verification

```sh
node --disable-warning=ExperimentalWarning --test scripts/engineering-control-plane/control-plane.test.mjs scripts/engineering-control-plane/phase2/phase2.test.mjs scripts/engineering-control-plane/phase3/phase3.test.mjs scripts/engineering-control-plane/phase4/phase4.test.mjs
node --disable-warning=ExperimentalWarning --import tsx --test scripts/living-map-linked-engineering-tests.ts scripts/living-map-component-workspace-tests.ts docs/release/engineering-v1/{readiness-witness,conflict-order-witness,cumulative-witness}.ts scripts/engineering-workspace-fixtures/*.test.ts
npm run test:control-room
npm run test:living-map
npm run test:living-map-metric-reads
npm run test:engineering-context
node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/eslint/bin/eslint app/internal/control-room/map app/internal/control-room/control-room.tsx app/internal/control-room/goals/{engineering-workspace.tsx,workspace-location.ts} app/api/internal/living-map/{workspace,notes} components/AppShell.tsx lib/living-map/{component-workspace,component-workspace-server,component-notes,engineering-health}.ts lib/observability/engineering-origin.ts scripts/{living-map-component-workspace-tests.ts,living-map-workspace-browser-tests.mjs,engineering-workspace-retry-browser-tests.mjs}
npm run build
```

The production build passed on the recovered application source with fixture-only local configuration and existing warnings.

Acceptance used local Chromium through Playwright with synthetic founder and ordinary-operator identities. The full goal handoff test passed against a local copy of the prior demonstration’s private ledger. It opened an actual linked goal, checked its integration revision, returned to the component and opened the scoped intake. The host reset removed that temporary ledger copy before publication. The source was recovered from the recorded patches into a persistent checkout. Post-recovery browser checks used a new private ledger for real note writes and replayed the checked-in TF-13 receipt for History and Improvements screenshots. The archived receipt remained tied to its original checked revision. The current demo ledger has no restored private engineering history.

The full browser command below requires the original engineering demonstration ledger or an equivalent local test ledger with the verified TF-13 work. Both commands use loopback auth and leave the supervisor offline. Supply the optional `CHROMIUM_PATH` if running with an installed Chrome executable.

```sh
export THREADFLO_ENGINEERING_ORIGIN=http://127.0.0.1:3710
export THREADFLO_ENGINEERING_BROWSER_LOGIN=http://127.0.0.1:3701/__fixture/operator
node scripts/engineering-workspace-retry-browser-tests.mjs
node scripts/living-map-workspace-browser-tests.mjs
```

The first command reproduced a lost idempotency key on the previous head and passes with independent request tracking. The acceptance script saves desktop, notes, Improvements, History and 390-pixel compact screenshots to `THREADFLO_BROWSER_ARTIFACTS`. [Local test receipt](verification.json)

## Spending and deployment boundary

This increment uses existing dependencies and local resources. Rendering, notes, history and session preview make zero model calls. Browser acceptance opened the existing goal and intake without submitting a live discovery. No external provider, paid service, production deploy or hosted database change was enabled. The branch opts out of Vercel deployment. GitHub Actions allowance was unavailable to the authenticated account, so this draft uses verified local checks and the [per-commit Actions skip](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs). Repository workflow settings are unchanged.
