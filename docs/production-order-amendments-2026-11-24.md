# Production Order Edit / Request Change — tested checkpoint

Authority: the owner's explicit six-screen contract and Figma section
[2774:6079](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=2774-6079).
All six high-fidelity contexts and screenshots were inspected before editing.
This report does **not** accept the older 63-frame Production matrix or the
415-state Sales matrix as complete.

**25 November owner clarification:** use C01 for **all** linked Production Order
details, including Sales entry. C01 `2774:6085` supersedes the old F33/O38 linked
details (F33 `2471:9974`, O38 `2464:15759`); it is no longer an unresolved authority conflict. Existing
source planning editors/confirmations remain separate from saved-order details.

## Operational implementation

- `/production?section=orders&order=<original-id>`: protected existing-order
  detail, Edit order, piece-specific Request change, pending communication,
  explicit worker response, recorded amendment and original history.
- `GET/POST /api/production/orders/amendments`: scoped actual context and one
  atomic edit/request/response contract. No client-supplied actor or worker
  acknowledgement is inferred. Required response method and staff note persist.
- Existing `/api/share/production/jobs/<id>/slip`: original issued snapshot plus
  accepted revision history; an explicitly selected pending request is labelled
  **not effective**. Historical amendment PDFs include only accepted history
  through the selected revision, not later changes. Distinct filenames retain
  the original JI and amendment references. Uses the existing Share sheet and
  prepare-before-tap native handoff / Download behavior.
- Existing issued instruction/ref upload controls are read-only. Original
  instructions, worker, identity and quantities also have database guards;
  the legacy `revise` request cannot bypass Request change.

Editing operates on the **unissued remainder**, not the originally issued
quantity. A changed description/instruction group splits the remaining work
into a new audited plan item, retaining the issued original item and every
original JI snapshot. Contact overrides, delivery and internal notes are
Production-only; they never rewrite the customer master or original SO.
Source allocation quantities are revalidated under the original planning locks.

Every request stores the explicitly selected current stock-row IDs **and their
permanent barcodes**, original item/JI/worker, instructions, reason, actor and
time. Acceptance is a separate immutable record. Requests and responses do not
alter stock, custody, approved charges, payment, accounting or source invoices.
Refusal does not pretend goods have returned: a new issue requires eligible
boutique stock and an actual recorded original return, then retains a linked
reissue record. Sequential stages preserve original barcodes and costs.

Original commands persist per actor/entity/order. A lost acknowledgement locks
the editor to its exact command and hash, including after reload. Only a known
SQL rollback **after checking the original operation ledger** can release a
stale uncommitted operation; a timeout, malformed acknowledgement or 403 cannot.
Loading/read-failure retry reinitializes the real context and retained draft.

## Canonical component map / visual evidence

`ProductionOrderAmendments` composes existing TaskHeader `554:166`, Field
`370:121`, Status `370:215`, Action V2 `1736:234`, and the existing Share sheet.
The exact existing 20px Back SVG matches Figma's asset byte-for-byte. No icon
package, font download, button variant, screenshot-as-UI or fake merchant record
was introduced. Manrope sizes/weights, native text line boxes, 14px card inset,
12px gaps, 350px cards and 46px footer actions follow the inspected nodes.

Six unscaled comparison pairs are in
[the review packet](design-review/production-amendments/README.md). The reference
contains 32px preview-only status chrome; the actual app does not simulate it.
Real fictional database references, dates, quantities and longer names remain
truthful and may wrap differently. Conditional prior-request history rows are
present when actual history exists; no history is fabricated to match C01.

## Verification

Browser plugin not available; installed Chrome + repository Playwright were used
at **390 × 844**. Healthy operational requests go to the actual Next routes and
native PostgreSQL, not intercepted workflow fixtures. Shell/auth bootstrap is
fictional. The read-error and lost-reply cases deliberately interrupt transport.

- **PASS** final complete connected amendment suite: six rendered screens,
  metadata edit, selection/deselection, two-of-three piece request, no effective
  change before acceptance, method/note validation, double tap, Back, actual
  pending/accepted PDFs, loading/read-error retry, committed-reply loss and
  reload/replay. No relevant page error or framework error overlay.
- **PASS** actual SQL/API: source snapshot/issued JI unchanged, unissued split,
  exact replay, changed-payload conflict, immutable history, wrong actor/store,
  private table/RPC grants, simultaneous same-operation requests and competing
  acceptance/refusal. One authoritative response wins, without physical effects.
- **PASS** rejection → blocked direct issue → actual boutique Job Receive →
  linked new Job Issue. Same original barcode and cost; replay has one link/slip.
- **PASS** follow-up actual sequential stage: that reissued piece returns to the
  boutique again, then a third linked issue preserves its permanent barcode,
  cost and original history. Exact replay creates one new link/slip and no money.
  Inspection raised a possible old-refusal blocker, but the real API test proved
  the existing retained return rows already satisfy it. No extra guard migration
  was required or retained. The dedicated sequential script resumes the original
  fixture's saved commands and never resets its workflow history.
- **PASS** raw-material boundary: metres do not mint garment identities or
  establish an invented issued garment count. Metadata remains editable.
- **PASS** local catalog security checks: four RLS-protected private history
  tables and eight private invoker functions with empty search paths; no
  anonymous execution or authenticated direct writes. This is not hosted
  Supabase Advisor or PR #37 release acceptance.
- **PASS** complete fresh native migration rehearsal: **113 actual Production
  branch migrations**, including this additive migration. Platform auth/storage
  scaffolding and vector stand-in are not production/Vision acceptance.
- **PASS** existing Production contracts and completion-read/PDF regressions.
- **PASS** targeted lint, restored-config TypeScript and optimized build. Full Production-branch lint retains the
  two pre-existing Purchase handoff `module`-name errors (out of scope here).

`npm run test:production:amendments:connected` requires an explicitly prepared,
fresh, fictional loopback fixture and the owned test server. It never resets or
deletes a database. Earlier interrupted test runs and fixtures were retained.

## Migration / release safety

Local-only migration:
`20261125050958_production_order_amendments.sql`.
Four private append-only history tables, scoped invoker RPCs, deterministic
source → plan → job → stock locking, original-operation replay and issue-history
guards. No table is exposed to anon/authenticated, and no new definer bypass is
used. No hosted migration, production deployment or main merge was performed.
Original migration/transaction contracts remain separate from PR #37's release
security gate.

## Explicit remaining exceptions / authority conflict

1. **Resolved 25 November:** owner explicitly approved C01 for all linked
   details, superseding Sales F33 `2471:9974` / O38 `2464:15759`. The approved Edit order and
   Request change controls are reused without adding an extra button variant.
2. Fabric/manufacturing and legacy unmapped issues cannot prove which planned
   garments were issued. Their original item quantities remain protected rather
   than inventing a conversion or premature piece IDs. Such work cannot use a
   piece-specific amendment until real eligible identities exist. This is an
   explicit safe capability boundary, not full acceptance of that combination.
3. No distinct rejected-result, multi-JI selector, corrupt-cache or legacy
   attribution frame was supplied in the six-screen section. Functional guards
   use existing components and truthful states; exact parity of those additional
   conditional states is not claimed.
4. Earlier 63-frame Production exceptions, the Sales parity count/reverification,
   O29 entry and later additional-advance entry remain separately tracked. This
   six-screen checkpoint does not close them or claim full-system readiness.

**READY FOR MERGE: NO** until the parent task's remaining parity, integrated
branch verification, design conflicts and release gates are closed.
