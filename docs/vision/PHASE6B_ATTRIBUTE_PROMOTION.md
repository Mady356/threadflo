# Phase 6B: human-approved product attribute promotion

Phase 6B lets an authorized employee propose a schema-valid Product Passport value, supported by an effective Phase 6A product link. A different, authorized reviewer must accept it before anything changes.

The rule it keeps: visual intelligence may suggest information, but only an explicitly authorized human review makes it accepted product knowledge.

**Branch.** `codex/vision-phase6b-attribute-promotion`, stacked on Phase 6A (`codex/vision-phase6-commercial-integration` at `ec5970e30b3f544725b8a758b5abe157b47804d2`).

**Migration.** `113`. It is additive and depends on unapplied 105–111. Before using `113`, every remote and local branch was checked: Phase 5A owns `110`, Phase 6A owns `111`, and `112` is left for Phase 5B. Migrations 105–111 are unchanged.

**Flag.** `THREADFLO_MOTIF_ATTRIBUTE_PROMOTION`, off by default. The server also requires `THREADFLO_MOTIF_COMMERCE` and `THREADFLO_MOTIF_IDENTITIES`. Nothing is applied to hosted Supabase and no flag is on anywhere deployed.

## Existing Passport contracts reused

| Need | Reused as is |
|---|---|
| Who can see the product and edit it in this branch | `passportAccess`: the `view_product_passport` and `item_master_edit` role functions, plus `entity_access` grants, including explicit `view: false` and `item_master_edit: false` denials. |
| The exact profile | `passportProfile`: the profile must belong to this product, business and current branch. |
| Target validity | `validateTarget`: the component must exist, the region must belong to that component, and the attribute must apply to the component category and region kind. |
| Value validity | The vocabulary in `clothing-vocabulary.v1.json`. A full dry run of `applyPassportReview` and `validateProfile` on the current document covers basis, evidence, `solid` exclusivity and `other` wording. |
| The write | `applyPassportReview`, unmodified: a `set` edit with basis `staff_observed`, a staff-note source, and an accept review event by the approver. `save_clothing_profile`, unmodified: the revision compare-and-set with append-only observations, review events and assets. |
| Current accepted value | `acceptedProjection`. |
| Local real-Postgres testing | The existing `passportLocalDB` adapter. It now allows the three promotion commands, using a positional-argument table, and is still disabled in production. |

No second attribute system is built. Promotion requests, reviews and results live in their own ledger. The value lives only in the Passport, as a normal observation and review event.

## Promotable attributes

| Attribute | Why it is allowed |
|---|---|
| `motif.family` (enum list: floral, paisley, leaf, vine, geometric, bird, animal, human figure, architectural, lettering, abstract) | It describes the shape of the motif, which is what a reviewed recurring drawing actually supports. It accepts `staff_observed`, applies to every garment category, and has `region_kinds: null`, so it fits any region or a whole part. |
| `pattern.family` (enum list: solid, stripes, checks, dots, floral, geometric, abstract, figurative, mixed) | A visible pattern, with the same basis and scope rules. `solid` cannot be combined with other values, as the existing validation enforces. |

`other` is excluded because the vocabulary requires original wording for it.

Not promotable:
- `motif.layout` and `motif.density`: arrangement and density depend on the garment region and cut, not on the drawing;
- `work.*`: appearance is not technique, as the vocabulary notes say;
- colour, which needs calibration;
- dimensions, fibre, supplier specifications, prices, stock settings and financial data.

The identity UUID and its working name are never values:
- the server accepts only exact vocabulary slugs;
- the database accepts only lowercase slugs of at most 41 characters, never `other`.

## Workflow

1. **Request.** A role that both holds `item_master_edit` and can read Phase 6A links (owner, admin, manager or purchase), with no branch grant denial, chooses:
   - the exact Passport profile; with several design, variant, lot or piece profiles there is no default;
   - the garment part and region, or the whole part;
   - the attribute;
   - one or more values;
   - a reason.

   The server reads the current accepted value and revision from the stored profile, never from the client. The record keeps:
   - the product, profile, Phase 6A decision, canonical identity and exact association;
   - the reference and its evidence pins (session, observation, asset version and hash, reference revision, capture target);
   - the target, attribute, proposed value, prior observation and value, and pinned Passport revision;
   - the requester, role, reason, timestamp and idempotency key.

   Only one open request may exist per profile, part, region and attribute.
2. **Independent review.** An owner, admin or manager with `item_master_edit` in the branch approves or rejects, always with a reason. That person must differ from both the requester (`promotion_self_review`) and the person who approved the Phase 6A link (`promotion_not_independent`). If no eligible reviewer exists, the request stays `requested`.
3. **Apply.** Approval and application are one database transaction, described below.
4. **Correct.** A governor can reverse an applied promotion through a compensating Passport review.

### States

Recorded events are `requested`, `approved`, `rejected`, `applied`, `stale` and `reversed`. The displayed status is derived from them:

| Status | Meaning |
|---|---|
| `requested` | Waiting for an independent reviewer. |
| `stale` | The evidence, the Phase 6A link or the Passport changed after the request. Before review this is computed; an approval attempt records it with its reason. |
| `rejected` | A reviewer declined it, with a reason. |
| `applied` | The value is in the Passport. |
| `needs_review` | The promoted value is still the accepted Passport value, but its evidence has since changed or the profile could not be read. It is flagged and never rolled back automatically. |
| `superseded` (6B.1) | A person later replaced the promoted value (`changed_since_promotion`) or cleared it (`cleared_since_promotion`) in the Passport. The original approval and history are kept, and nothing is restored or overwritten. |
| `reversed` | A compensating Passport review restored the prior value. |

`approved` is always written together with `applied` in the same transaction, so it is never seen on its own.

How an applied promotion is shown (6B.1). The server derives the observation the Passport accepts today for the promotion's exact profile, part, region and attribute, using `acceptedProjection`, and compares it with the observation recorded on the `applied` event:
- a different observation, or none, means `superseded`, whatever the evidence says;
- the same observation with evidence that is no longer eligible means `needs_review`;
- the same observation with eligible evidence means `applied`.

Changes to other attributes, regions or profiles raise the Passport revision but do not change this field, so they never mark a promotion superseded.

## Eligibility

Eligibility is rechecked from authoritative records at request time, again inside the approval transaction, and on every read (`motif_promotion_link_check`). A client-sent `effective: true` is ignored. The check returns the first failing reason:

1. The decision exists for this business, branch and product (`link_mismatch`).
2. The decision is current (`link_superseded`) and `approved` (`link_not_approved`).
3. The canonical identity still resolves to the identity pinned when the request was made (`identity_changed`), and that identity is confirmed (`identity_not_confirmed`). A merge, split or unmerge that changes the meaning makes the request stale.
4. There is no Phase 6A disagreement under that canonical identity (`link_needs_review`).
5. The exact cited association is still current and accepted, and still belongs to that identity (`evidence_changed`, `identity_changed`).
6. `motif_identity_evidence_eligible` still holds, covering the saved region, stored photograph, active link, generation and review policy (`evidence_ineligible`).
7. The reference revision, asset version, hash and session match the Phase 6A pins (`evidence_changed`).
8. The capture session still targets this product (`binding_changed`).
9. The product is still in this business group and branch (`product_moved`).

The approval transaction also requires the Passport revision to equal the pinned revision (`passport_changed`).

## Atomicity and concurrency

`decide_motif_attribute_promotion` runs as one transaction. Locks are taken in the same order as Phase 4 decisions, Phase 4 revocation and Phase 6A, so they cannot deadlock against each other:
1. the evidence `FOR SHARE`;
2. the identity chain `FOR SHARE`, in UUID order;
3. the Phase 6A decision `FOR SHARE`;
4. the promotion `FOR UPDATE`.

Within that transaction, approval:
- rejects any caller whose `expectedEventId` is no longer the latest event, so another reviewer completed or superseded it first;
- rechecks eligibility and the Passport revision, and records `stale` with the reason instead of applying when either fails;
- checks the server-built document:
  - its revision is the pinned revision + 1;
  - it adds exactly one observation and one review event;
  - the new review event is an accept whose `decision_id` starts with `passport:<promotion id>:`, by this approver, for this target and attribute;
  - the new observation has the requested value, a `user` producer equal to the approver, and basis `staff_observed`;
  - subject and components are unchanged.

  A forged document, a model observation, smuggled extra changes or a missing document all fail with `promotion_document`;
- checks the whole document (6B.1). With the revision, `evidence`, `observations` and `review_events` removed, the submitted document must equal the stored one exactly. Each of those three arrays must be the stored array, unchanged and in order, with exactly one element appended (`motif_promotion_appended`). The appended evidence must be the approver's `staff_note`, and it must be the new observation's only evidence. A changed asset, analysis run, existing evidence record, existing observation or review, vocabulary or schema version, catalogue kind, photo selection, or any added section is refused;
- writes `approved`, then calls the existing `save_clothing_profile(p_business, profile, pinned revision, document)`. If that compare-and-set fails, it raises and rolls back everything;
- writes `applied`, with revision before and after, the Passport operation ID and the observation ID.

The Passport value and the promotion result therefore commit together or not at all. A network failure after commit is safe:
- retrying with the same idempotency key returns the saved result;
- a retry from a reviewer whose view is outdated gets `409`.

The Passport operation ID is the promotion ID, so `applyPassportReview` itself refuses to apply the same promotion twice.

## Audit and reversal

- **Immutable history.** The promotion header and events are append-only; update and delete raise `history_immutable`. The Passport keeps the observation and its review event as it does for every human review. Each event records who acted, their role, when, the reason and the revisions. The observation's note names the promotion, the Phase 6A decision, the identity and the requester. Requester and source provenance are therefore in both places, though the shared Passport view hides notes as it already does.
- **Reversal document (6B.1).** With the revision and `review_events` removed, the document must equal the stored one exactly, and `review_events` must be the stored array plus one correcting event: accept the prior observation, or clear. Observations, evidence, assets, runs and everything else are unchanged.
- **Reversal.** A governor gives a reason. Through `applyPassportReview`, the server re-accepts the prior observation, or clears the field if there was none or it no longer exists. The database runs reversal only while the field's latest accept or clear review is still the promoted observation; otherwise it returns `promotion_reconcile`. Any later human change is therefore reconciled by a person in the Passport, never undone blindly. Reversal uses the same revision compare-and-set and records `reversed`.
- **Stale after application.** If evidence goes stale after application, the promotion shows `needs_review` and nothing is changed. A reviewer can then reverse it or leave it.

## Interface

There is no new page or navigation entry.

History stays visible (6B.1):
- Every product row in the motif-to-product view gets the section, not only effective ones. A row whose Phase 6A link is no longer effective shows no request form; it says new requests need an effective link, and still lists earlier promotions so reviewers can inspect them and reverse them where permitted. Rows with no history stay quiet.
- Superseded and needs-review promotions link to the Product Passport.
- The Product Passport page (`/products/[id]/passport`), only when the flags are on, links to `/purchase/motif-commerce?product=<id>`. That route shows the same promotion history for one product in its current branch, without needing a motif. It reaches promotions even after a split, unmerge or revocation means no motif row shows the product.

When the flag is on, each effective product row in the existing motif-to-product view (`/purchase/motif-commerce`) gains a compact "Product Passport attribute" section below the Phase 6A link actions. The motif's crop and identity, and the product's confirmed link, are already shown above it. The section contains:

- **Request controls:** a profile select, with no default when there are several; garment part and region; attribute; value checkboxes from the vocabulary; and a reason.
- **Values side by side:** "Current accepted value" against "Proposed value", and in history "Accepted before" against "Proposed".
- **Each request:** its status in plain words, a compact history listing who requested, approved, applied, rejected, found stale or reversed, with the role, time and reason. Actions appear only to people allowed to take them:
  - Approve and Reject for an independent governor, never for the requester;
  - Record as stale;
  - Reverse.
- **Confirmation:** every action uses the existing confirmation pattern, and the summary says nothing operational changes.
- **Other states:** loading, read error, no profile in this branch, not permitted, conflict (`409` reloads the view with the reason), stale result, completed, and synthetic preview.

`?preview=1` uses synthetic data, with statuses computed by the real `promotionStatus`. It shows:
- product 1: applied and requested promotions;
- product 2: a superseded promotion;
- product 3: a link needing review, with an applied promotion whose evidence changed (`needs_review`), the request form disabled, and Reverse available.

Screenshots:
- `docs/vision/phase6b/preview-request.jpg` (phone width, no horizontal scroll);
- `docs/vision/phase6b/preview-stale-review.jpg` (stale row with the reverse confirmation);
- `docs/vision/phase6b/preview-product-history.jpg` (product-scoped history).

The page also needs the Phase 4 and Phase 6A flags.

## Schema (migration 113)

- `vision_attribute_promotions`: the immutable request header. It holds references and pins only (product, profile, decision, identity, association, reference, evidence pins, target, attribute, value, prior, revision, requester, reason, idempotency key) and never copies photographs or profiles.
- `vision_attribute_promotion_events`: an append-only event log with a sequence number and an optional idempotency key.
- Functions:
  - `motif_promotion_link_check`: the eligibility check;
  - `motif_promotion_lock`: takes the locks;
  - `motif_promotion_view`: builds the returned record;
  - `request_motif_attribute_promotion`, `decide_motif_attribute_promotion`, `read_motif_attribute_promotions`.
- Access: RLS is enabled, and `public`, `anon` and `authenticated` have no grants. Only `service_role` may select or insert and execute the functions.

## Tests

`npm run test:vision-phase6b` runs:
- `scripts/vision-phase6b-tests.ts`: unit tests for the allowlist, value and target validation, document building, reversal, status, and a source scan;
- `scripts/vision-phase6b-integration-tests.ts`: a throwaway PostgreSQL 17 cluster driving the real server functions through the Passport adapter, with migrations 108, 109, 111 and 113 and the unmodified `save_clothing_profile`. It reports `BLOCKED` and exits with code 2 if `initdb` is unavailable.

Coverage:

| Area | Cases |
|---|---|
| Eligibility | A proposed link versus an effective one. The wrong product for a decision. A profile belonging to another product. A missing profile. Another business. Another branch. A client-sent `effective` flag ignored. A merged-identity conflict. A removed photograph. Revocation, both before a request and after application. |
| Authorization | A purchase requester is allowed. Sales is refused. A manager with an `item_master_edit: false` grant is refused. The requester cannot approve, by role or as themself. The Phase 6A approver is refused. A missing reason is refused. Another business is refused. |
| Validation | Valid values are accepted. Refused: unsupported fields (colour, `motif.layout`, `work.technique`, fibre); a motif UUID; a working name; `other`; empty or duplicate values; `solid` with `floral`; an unknown region; another component; a missing target. |
| Transactions | Commit with a revision check. A stale revision recorded as stale with the newer human value kept. Two concurrent reviewers on separate connections, where exactly one applies. A duplicate key replays, and the same key with different details is refused. A simulated interruption after the Passport write rolls everything back, and a retry then succeeds. Replay after commit. Exact history (`requested`, `approved`, `applied`). Reversal to the prior value. Reversal refused after a later human change. Stale evidence after application flagged as `needs_review`. Five forged documents and a missing document refused by the database. |
| 6B.1 | An unrelated pallu edit keeps a body promotion `applied`. A person replacing a value gives `superseded`/`changed_since_promotion`; clearing it gives `cleared_since_promotion`, and reversal is still refused with `promotion_reconcile`. A photograph revoked after application gives `needs_review` with the value and history intact, a superseded promotion stays superseded, the product-scoped path returns the same history, and a reviewer's reversal still works. Nine approval forgeries keep the observation, review and evidence counts but alter an existing evidence record, an analysis run, the catalogue kind, the vocabulary version, the photo selection, an asset, an existing observation, an existing review, or the new evidence's kind. Seven reversal forgeries alter an observation, add an observation or evidence, or change an asset, run, catalogue kind or the correcting event. Every one is refused, and the Passport row and promotion ledger are byte-identical afterwards. Unit tests run the same states through the real `acceptedProjection`. |
| Noninterference | The sibling variant's profile is untouched. Products, SKU and barcode, sales, stock, purchases, a Tally-sync sentinel and the Phase 6A ledger are byte-identical. No source path writes operational tables or `save_clothing_profile` directly, or creates model observations. Grants are service-only. |

Mutation checks confirmed the tests catch weakened safeguards. Each of these, removed on its own, makes the suite fail:
- the link-approver independence check;
- the original document-shape checks;
- the 6B.1 approval whole-document comparison;
- the reversal whole-document comparison;
- the observation append check. A signed-in browser or API workflow was not run, because there is no safe hosted test database or credentials.

## Integration blockers

- Hosted migrations 105–111 and 113 must be applied in order, after Phase 5B settles `112`.
- A signed-in pass with real roles, grants, profiles and Phase 6A data has not been done.
- The Passport page links to the promotion history but does not mark the individual attribute as `needs_review` inside its own detail view.
- The product-scoped history reads the product's current branch. Promotions recorded while the product was held by an earlier branch are visible from that branch.
- Each product row loads its own promotion history, one request per row.
- The read of promotions for one product is not paged.
- Phase 6A's product-level link applies to the product. The reviewer chooses which profile gets the value; nothing proves a motif is present on every variant or piece.

Real-saree retrieval accuracy stays `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.
