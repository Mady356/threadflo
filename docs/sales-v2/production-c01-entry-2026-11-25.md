# Linked Production details — C01 entry checkpoint, 25 November 2026

**Implemented owner decision:** “Use C01 for all linked Production Order
details.” Production C01 is `2774:6085`, not Sales Cart C01 `2455:7165`.
The six-screen behavioral contract remains authoritative. No new screen,
button variant, hidden Order-actions entry or business operation was invented.

## Actual routes and component map

| Entry | Operational result |
| --- | --- |
| Saved Sales Order → Open Production Order | Actual linked `/production?section=orders&entity=:entity&order=:plan` → `ProductionOrderAmendments`, C01 |
| Fulfilment → linked Production Order | Same actual plan; source-aware Back returns to the originating fulfilment screen |
| Multiple linked plans | Existing source-filtered Production list; selected plan uses C01, without picking an arbitrary source |
| Production list / direct URL / reload | Same protected C01 detail; existing Production Back fallback |
| Edit order / Request change | Existing approved C02/C03 and protected context, original-operation recovery and immutable history |

Historical `ProductionPlanRecord` remains in source for traceability but is not
mounted as an alternative linked detail. Production Order creation confirmations
and source planning editors remain distinct; they are not replaced with C01.
Job Issue creation remains through the existing Jobs workflow. C01 has only its
approved Edit order and Request change actions, not an added Create Job Issue.

The existing header Back accepts only an ordinary Sales detail/fulfilment path
for a real source SO of this exact plan. Foreign source/entity, external or
escaped redirect, extra query/action, duplicate ID/entity and hash are rejected.
This is navigation only: no authorization or mutation endpoint was broadened.

## Source authority and matrix

The exact Figma C01 context and screenshot were re-read. The existing canonical
Manrope/Ajrakh TaskHeader, card, field and footer components are reused, including
the existing exact Back asset. No CSS, font, icon package or design token changed.

O38 `2464:15759`, F33 `2471:9974` and the equivalent partial-path F35
`2471:10470` are explicitly **superseded saved-detail presentations**. Their
native renders/history are retained; they are not new visual PASSes. O28/O43's
separate created confirmations are not superseded.

The evidence generator and its tests now preserve that distinction in each
affected matrix row and registry verification metadata. Reconciled historical
counts are visual **392 PASS / 18 FAIL / 5 NOT VERIFIED**; scoped functional
**404 PASS / 2 FAIL / 9 NOT VERIFIED**. Three old native-detail references move
from active runtime to explicitly superseded history, not into PASS. Other rows
retain their earlier evidence: **this is not a fresh current-head 415-state
acceptance sweep**. The scoped C01 checks below are separate current evidence.

## Verification environment and evidence

Browser plugin not available; repository Playwright with installed Chrome was
used at `http://127.0.0.1:3210`, **390 × 844**, with an additional **320 × 600**
UI check. All evidence uses fictional local records. Hosted credentials were
blanked; no real customer evidence was uploaded. The owned dev server was stopped
after testing. Native PostgreSQL fixture history was retained, never reset.

| Check | Result / scope |
| --- | --- |
| Page identity, nonblank content, framework overlay | PASS for actual C01 component, source URL and reload; no page exceptions |
| Figma comparison | C01 header/card/footer hierarchy, Manrope sizes, spacing and actions inspected against the exact native frame at390×844; long real references and truthful unavailable state wrap rather than use sample facts |
| Actual Sales source navigation | PASS from both original SOs; C02 unsubmitted contact edit → Back → C01 → Back to exact originating SO; both fictional fulfilment contexts also return to their exact source URL |
| Actual API/database boundary | PASS; protected SQL snapshots of original SO/PRD, inventory rows, movement/JI/JR/accounting/SI totals identical before and after entry/edit-draft/Back/reload |
| UI loading/error/recovery | PASS mocked transport: delayed original context,503, malformed version, Retry original context; no uncertain data promoted to an editable state |
| Unissued / issued / unavailable | PASS UI fixtures: no-issue Edit, disabled Request; identified issued work opens C03 with Save disabled before explicit selection/details; actual raw-material job cannot invent garment identities |
| Existing issue navigation | PASS: source plan lookup/loading/empty/error, exact selected plan, actual date input, durable incomplete draft, blocked material-less confirmation |
| Console health | No page exceptions; intentional mocked403/503 cases and actual optional `/api/item-naming`503s retained in packets, not described as a clean network |
| Static / regression | New navigation unit suite, Sales allocation suite, full Sales domain+completion suites, Production contract and completion-read/PDF suites, matrix and registry assertions PASS |
| Lint / TypeScript / optimized build | Global lint0errors/134existing warnings; affected source lint, restored-config TypeScript and final optimized build PASS; no suppression or dependency update |

[Portable screenshots and result packets](evidence/production-c01-entry/README.md)
separate actual API/native proof from fictional HTTP UI-state checks. The
existing [six-screen comparison packet](../design-review/production-amendments/README.md)
remains the native-layout reference; 32px Figma status chrome is not application UI.

The new connected run reopens the **already completed** local c03 journey from
the prior checkpoint; it does not claim to recreate two SOs/JI/JR/invoices this
turn. It verifies retained one JI, two JR, five sold permanent identities, two
SIs, ₹5,250 actual fictional payments and15m raw balance, with no additional
posting. The prior browser-created full journey is preserved in the separate
[connected amendment packet](evidence/production-amendments-connected/README.md).

Key commands: `npm run test:sales:v2:production-navigation`,
`npm run test:sales:v2:production-edits`, `npm run test:sales:v2`,
`npm run test:production:contracts`, `npm run test:production:completion-reads`,
the plan-record/bridge/connected browser scripts, `npm run lint`,
`npx tsc --noEmit`, `npm run build`, and the tested-code manifest check.
The final source/config/asset/test/migration bytes are recorded by
`docs/sales-v2/evidence/tested-code-manifest.json`; the PR identifies the exact
tested merge commit. Documentation/evidence is excluded from that fingerprint.

Final inventory: **2,339 operational files**, SHA256
`619112ce27922af72052581c8ad2806e1d96dd60f917180c001f65eb83dd4649`.
Exact tested functional merge: `23a2c72e6d11ce0f1be4525be907c0ca0ee8154f`.
The follow-up commit updates documentation/matrix metadata only; it does not
change the tested operational bytes.

## Remaining exceptions — READY FOR MERGE: NO for both PRs

- This closes the C01-versus-Sales-detail authority gate, not the remaining
  63-frame Production /415-state Sales parity and full current-head acceptance.
- Sales O18/O19 impact obligations still need the explicit link/disposition
  contract; an unrelated accepted amendment cannot mark them arbitrarily resolved.
- Creation-confirmation differences O28/O43, other older visual differences,
  rejected O29 overflow and later additional-advance entry remain separately open.
- Raw/legacy work cannot infer issued garment identities; conditional multi-JI,
  rejected/corrupt-cache states without distinct approved frames remain qualified.
- PR37, hosted/restored-data/real-auth/device/print/native-share and merchant
  acceptance remain separate release gates.

PR29 remains stacked on PR23 through a normal controlled merge. No main merge,
force-push, hosted migration, deployment, Purchase/More change, Drive/Figma write
or dirty Vision-worktree change was made.
