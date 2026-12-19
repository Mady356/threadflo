# Verification evidence

Tested from isolated PR106 worktree on macOS with locked dependencies. No hosted data mutations, deployment or RunPod rental. Live inference and engineering mocks are separate.

| Check | Result |
|---|---|
| New classification invariants | 20 passed: view guards, multi-values, tenant/version/order cache separation, model refusal of supplied facts, identity retention, correction/original history, timezone cutoffs, exact variant ownership, source retirement, authorization and hash checks, ambiguous dispatch hold, model-version mismatch, budget reservation |
| Existing category protocol suite | 25 passed; original saree and provisional cap semantics retained |
| Existing Passport suite | Passed review/clear/reject, persistence projection, original identity, revision/idempotency and stock buckets |
| Existing cap pilot suite | Passed local PostgreSQL publication/reopen, lease and profile isolation, shortlist/review and image sizing; simulated transports labelled as such |
| Smart Capture suite | Passed quality, purpose separation, integration guards |
| Generated contract drift | Passed `generate-capture-types.mjs --check` |
| Database | Disposable PGlite executes draft cache SQL; tenant uniqueness, no client access, receipt immutability. Existing canonical `save_clothing_profile` publishes/reopens new provenance and rejects stale revision |
| Full TypeScript | Passed; no emitted files |
| Production build | Passed: optimized compilation and 358 static pages. Existing image, hook, Supabase Edge-runtime and SQLite warnings remain; no new lint errors |
| Changed-file lint | No errors; six existing `img` optimization warnings on existing Passport/More photo elements |
| Paid-call resume | Revalidated 74 original/blinded images, exact prepared hashes, all questions/model/order/provider request IDs and 243 raw receipts; 243 reused, **zero new calls** |

## Browser flow

Chrome extension through the CUA browser runtime. Local URL: `http://127.0.0.1:3156/design-review-assets/classification`. The fixture is development-only, explicit opt-in, exact loopback host only, and uses a public photo with synthetic identity and a file-backed local transport. It renders the actual shared Passport component and uses the actual server `applyPassportReview`. It is not a hosted staging integration claim.

Flow: existing product → More details → Crown structure → change Structured to Unstructured → Save → reload → More details. The reloaded field displays **Unstructured · Reviewed**. The saved JSON retains every original model observation, the source hashes/evidence and original subject. The appended user observation retains links to all source photos. No merchant product, supplier mapping or stock changed.

Page identity, meaningful content, no framework overlay after fixture setup, evidence image and correction interaction checked. Native desktop viewport and 390×844 mobile checked. Mobile rows wrap without horizontal clipping. Screenshots: `app-cap-details-before.jpg`, `app-cap-details-reloaded.jpg`, `app-cap-details-mobile.jpg`; corrected fixture record: `ui-profile.json` in the complete local evidence.

The initial harness lacked the existing AuthProvider and displayed a runtime error; adding the provider fixed it. Existing overview widgets outside this isolated test still request authenticated catalogue/colour APIs and display an authentication-required state. Those unrelated operational widgets and full More catalogue edits were not validated by this fixture. Browser extension warnings came from the wallet extension, not the app. Full hosted staff login/upload/CAS/agent authorization are not newly tested here; the previous matching rehearsal remains separate evidence.

## Design boundary

Read original approved Item details `2582:5514` and workflow index `454:30`. Created a separate proposed page `3045:62`, board `3045:63`, with four editable panels using approved Manrope typography, existing colour bindings and Threadflo button instances. The horizontal container initially clipped the panel content; changing its cross-axis sizing to hug content fixed it, verified by screenshot. No approved frame or prototype wiring was changed.

[Review proposals](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=3045-63). Wording, optional-photo placement and conflict cues still require design approval. Proposed screens are not approved or deployed screens.
