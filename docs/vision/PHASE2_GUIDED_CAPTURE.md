# Phase 2 guided saree capture

Depends on Phase 1 commit `723ecb3bc22220561294ca96d1612fb24316e755` and migration `105`. Migration `106` is additive and unapplied.

The employee workflow is off unless `THREADFLO_GUIDED_CAPTURE=1`. That flag is read on the server. Purchasing, receipts, inventory, and product saving do not wait for this workflow.

`visual_regions` was not reused. Those rows belong to a pipeline run and a `visual_product_images` record. Phase 2 stores human outlines on `capture_assets` in `vision_region_observations`. A region does not accept colour, motif identity, or any other product attribute.

An overview remains the primary whole-layout photograph. Body, border, and pallu outlines and detail photographs can support review. Pallu is not its own analysis task. A motif outline or motif-detail photograph stays usable while whole-layout coverage is unverified.

A saved photograph reopens through `GET /api/capture/assets/:id`. Metadata supplies the stored dimensions and orientation. `?view=oriented_source` is the display URL. A browser object URL is only an unsaved preview. Orientation 6 and 8 swap the annotation axes. The original bytes stay unchanged.

The same business, user, draft, and line reopen one session. The key is derived from that purchase context, so a second device of the same user finds the same session. A submitted or abandoned session stays closed. Fold attempts come back from the stored correction. A photograph that never finished saving asks the employee to capture it again.

Region saves check the session, actor, and the current stored product photograph before looking up an idempotency key. The key belongs to that business, session, actor, photograph, version, and geometry. A manager can read a session in an entity they can access. A manager cannot change another person’s draft. An overview saved when the purchase line has no primary photograph is finalized through the existing asset, without uploading the bytes again. An existing primary photograph is left in place and can be reused as the overview.

Retail Purchase Add Photo and the earlier guided camera both open specialist capture and return to the same draft and line. The camera reviews the photograph before Use photo or Retake.

Figma and the brain document were not readable from this environment. The screen uses the existing purchase camera chrome (`gpc`) and returns to the same purchase draft and line. Migration `106` remains unapplied. The flag stays off.
