# Phase 4: human-reviewed motif identity catalogue

Base: `codex/vision-phase3b-motif-gallery` at `5efab032a9a657e8ac74a59d0c654b099a9b5a74` (rebased from `bcb6ab7` after PR #25 advanced). Migration `109` depends on unapplied migrations 105–108. Nothing is applied to hosted Supabase. The flag `THREADFLO_MOTIF_IDENTITIES` is off by default and separate from `THREADFLO_MOTIF_GALLERY`.

A motif identity names one recurring drawing. It is not a SKU, colourway, supplier article, product variant, or complete saree design. Real-saree retrieval quality stays `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.

## Data model (migration 109)

| Table | Holds | Mutability |
|---|---|---|
| `vision_motif_identities` | UUID, business, branch, working name, description, status (`proposed`, `confirmed`, `merged`, `archived`), `canonical_id` redirect, origin (`reference` or `split`), seed reference, revision, creator, confirmer | Never deleted. Scope, creator and origin are fixed. Every update must raise `revision` by exactly one. |
| `vision_motif_identity_associations` | One row per decision on an identity/reference pair: state (`proposed`, `uncertain`, `accepted`, `rejected`, `removed`), evidence pin (reference revision, vector digest), actor, role, reason, `previous_id` | Append-only. A row can only be closed once (`superseded_at`, `superseded_by_event`). |
| `vision_motif_identity_events` | Every decision: actor, role, kind, identity, related identity, reference, new and closed association IDs, before/after, reason, reversed event, idempotency key | Append-only. |
| `vision_motif_identity_aliases` | Human labels. The same alias on two identities does not join them. | Append-only. |
| `vision_motif_identity_relations` | `possible_same`, `confirmed_distinct`, `superseded_by`, `split_from` | Append-only. A relation can be retracted once. |

No photograph, crop, or vector is copied. Associations point at `vision_motif_references` from Phase 3B.

## Association rules

- An identity/reference pair has one current row. A change closes it and opens a new row.
- A reference can be accepted by at most one identity at a time (partial unique index plus an explicit `association_contradiction` check).
- `proposed`, `uncertain` and `accepted` need eligible evidence. That means a shared, live, worker-pinned crop whose latest usability is `usable` and latest inclusion is `include`, with no reviewer disagreement. This mirrors the migration 108 snapshot policy.
- The crop's source must also still be current. Its capture session must not be abandoned. Its region must still be the saved observation at the same revision, geometry and photograph hash. Its photograph must still be stored at the same version and authoritative hash, with no removal requested. Its session link must be active at the same generation and version. A re-annotated region, replaced photograph or deactivated link blocks new decisions even when the crop itself was never revoked. Earlier decisions are left as recorded and shown as "no longer eligible evidence".
- `rejected` and `removed` need a reason.
- Draft crops and crops from another branch or business are refused and never appear in the catalogue read.
- When a crop is revoked in Phase 3B, a trigger closes every live link to it and writes an `evidence_revoked` system event. A later review that makes a crop ineligible does not close the link. The catalogue marks the link "no longer eligible evidence" so a person can remove it.
- Identity changes never rewrite the photograph, region, feature vector, gallery review, or snapshot.

## Authority

Roles come from the existing hierarchy. No new role is added.

| Action | Roles |
|---|---|
| Propose identity, propose or mark an association uncertain, reject an association, add alias, record `possible_same` | owner, admin, manager, purchase |
| Confirm identity, accept or remove an association, rename, merge, reverse merge, split, reverse split, archive, record `confirmed_distinct` | owner, admin, manager |

The server checks branch access with `captureScope(actor, entity, "product")` before every call. Only `service_role` can execute the SQL functions or read the tables.

## Merge and split

- **Merge** (`merge`): the source becomes `merged` with `canonical_id` pointing at a confirmed survivor. Both UUIDs stay. Associations are not moved, so the source's crops count toward the survivor while the merge stands. The survivor must be a confirmed root, which prevents cycles. A merge is refused while a `confirmed_distinct` relation joins the pair.
- **Reverse merge** (`unmerge`): allowed only while both identities are still at the exact revisions the merge event recorded. Any later rename, association change, merge or split on either side refuses it with `reversal_conflict`, so a person must correct it with a new decision. If it is allowed, it restores the source's earlier status, clears the redirect, and retracts the `superseded_by` relation.
- **Split** (`split`): only the listed accepted associations move. Each is closed on the source and reopened on the target, which is an existing confirmed identity or a new identity created by the split. Unlisted crops stay.
- **Reverse split** (`unsplit`): allowed only while the source and target are still at the revisions the split event recorded, every moved crop is still accepted on the target, and every moved crop's evidence is still eligible. Otherwise it is refused with `reversal_conflict`, `split_conflict` or `evidence_ineligible`. A target created by the split is archived if nothing else is linked to it.
- Historical UUIDs resolve through `resolveIdentity` along the redirect chain.

## Concurrency and idempotency

- Every association change also raises the identity's revision. That includes a link closed by the system when its crop is revoked. The revocation trigger locks in the same order as decisions: the revoked reference first, then identities in UUID order, then associations.
- Every identity-changing action carries `expectedRevision`. Merge and split also carry the target's revision. Association changes carry `expectedAssociationId`, which is the current row a reviewer saw.
- Each decision runs as a single transaction and takes its locks in this order:
  1. A `FOR SHARE` lock on every crop it relies on, together with that crop's session, region, photograph and link rows (`motif_identity_lock_evidence`).
  2. Row locks on the identities it touches, in UUID order.
- A revocation or source edit that overlaps an accept therefore waits for it, and its trigger then closes the new link. An accept that overlaps an uncommitted revocation waits for it, and then refuses the crop. Taking the locks in the same order as revocation avoids deadlocks.
- Every request carries an idempotency key. A replay with the same body returns the saved result. A replay with a different body or actor is refused. Two simultaneous first uses of one key fail the second request with a 409, and retrying it replays the result.

## Interface

`/purchase/motif-identities?entity=<branch>` behind the flag. The page is not linked from the Purchase workflow. `?preview=1` renders a labelled synthetic catalogue and saves nothing.

The flow is: choose crop, optionally show similar identities, then create or associate, then confirm. Suggestions come from the existing Phase 3B snapshot search and only point at confirmed identities that a person already accepted. The cosine is shown as ranking context. Every consequential change opens a confirmation, and its idempotency key survives a retry. The page has loading, empty, permission, conflicting-edit (409 reloads), revoked or ineligible evidence, and failed-save states.

Screenshots from local test mode, which has no database, so crops show as unavailable: `docs/vision/phase4/preview-identity-split.jpg` and `docs/vision/phase4/preview-reverse-merge-confirm.jpg`.

## Tests

`npm run test:vision-phase4` runs:

- `scripts/vision-phase4-tests.ts`: flag, role matrix, UUID resolution and cycle guard, identity view, suggestions never accept, and no operational or score paths in decisions.
- `scripts/vision-motif-identity-migration-tests.mjs`: applies 108 and 109 to a disposable PGlite database and runs the milestone. Reference A proposes identity X, which is confirmed. B is accepted into X by mistake and then corrected into Y. X is renamed, merged into Y, and the merge is reversed. A split of Y is made and reversed. A crop is revoked. The test then inspects history, grants, private drafts, cross-branch and cross-business refusals, stale revisions, and unchanged product and purchase sentinels.

- The PGlite suite also covers each kind of stale source evidence, a merge reversal refused after the survivor changed, and a split reversal refused after the target or source changed.
- `npm run test:vision-phase4:concurrency` (`scripts/vision-motif-identity-concurrency-tests.mjs`) starts a throwaway local PostgreSQL cluster and runs two overlapping transactions: a revocation against an accept, in both orders. Without `motif_identity_lock_evidence`, the first case fails, which confirms the test detects the race. The test reports BLOCKED if `initdb` is not available.

## Limitations

- The catalogue read is not paged.
- The eligibility rule copies the migration 108 policy and the `save_motif_reference` source checks, so a change to either must be made in both places.
- Reversal is strict. Once either side changes, including a crop revocation, a merge or split cannot be undone automatically. A merged identity then stays merged.
- Future work: an explicitly reviewed correction operation that restores a merged or split identity after intervening changes, with its own authority, rationale and history. It is out of scope for Phase 4 and is not implemented.
- No hosted database or real Supabase auth was exercised. The browser check used local test mode with the synthetic preview.
- There is no promotion into product attributes. That needs a separate, authorized workflow.

## Next milestone

Gather an independently reviewed set of real saree motif crops, with development families kept apart from the holdout. Use this catalogue to record which crops share a drawing. Then measure retrieval against those human identities, so suggestions can be evaluated instead of only displayed.
