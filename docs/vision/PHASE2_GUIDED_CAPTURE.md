# Phase 2 guided saree capture

Depends on Phase 1 commit `723ecb3bc22220561294ca96d1612fb24316e755` and migration `105`. Migration `106` is additive and unapplied.

The employee workflow is off unless `THREADFLO_GUIDED_CAPTURE=1`. That flag is read on the server. Purchasing, receipts, inventory, and product saving do not wait for this workflow.

`visual_regions` was not reused. Those rows belong to a pipeline run and a `visual_product_images` record. Phase 2 stores human outlines on `capture_assets` in `vision_region_observations`. A region does not accept colour, motif identity, or any other product attribute.

An overview remains the primary whole-layout photograph. Body, border, and pallu outlines and detail photographs can support review. Pallu is not its own analysis task. A motif outline or motif-detail photograph stays usable while whole-layout coverage is unverified.

Figma and the brain document were not readable from this environment. The screen uses the existing purchase camera chrome (`gpc`) and returns to the same purchase draft and line.
