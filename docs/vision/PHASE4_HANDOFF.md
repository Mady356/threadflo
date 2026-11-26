# Phase 4 handoff

Phase 3B keeps a business-owned gallery of crops a person has reviewed. A search returns ranked candidates. It does not decide that two crops are the same motif.

Phase 4 is where a stable motif identity can be proposed. Do not start it from this branch.

## What Phase 3B already stores

- A reference row cites one saved region, one photograph hash, one crop, and one DINOv2 pin.
- A review event is append-only. Two reviewers can disagree, and the crop stays out of the shared snapshot while they do.
- A snapshot checksum covers the eligible product-target references. A new review creates a new snapshot.
- Draft photographs stay with the employee who captured them. They are not copied into the shared snapshot.
- The feature job uses the existing garment worker. The request that saves a region does not run DINOv2.
- The scientific evidence hash ignores cache status. Migration 107 still stores the hash the server sends. That correction is on this branch. PR #24 still hashes the cache status.

## What Phase 4 must not inherit

- Do not treat a cosine as a calibrated identity probability.
- Do not turn a provisional reference group into a SKU, supplier article, colourway, or product attribute.
- Do not set `attributesAccepted` or `motifIdentityAccepted` from a gallery decision.
- Do not mix `keyless-fixture-v1` into a business gallery.
- Do not report the fixture recall as real-saree accuracy. The real-garment result is `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.
- Migration 108 is unapplied. Migrations 105, 106, and 107 stay unapplied.

## Open measurement

The encoder has not been measured on independent real photographs for colour, scale, spacing, arrangement, blur, or lighting. Phase 4 should wait for that labeled set, with development families kept apart from the final holdout.
