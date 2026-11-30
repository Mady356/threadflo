# 03 — Protocol registry

Module: `lib/vision/category/protocol.ts`. Schema id: `threadflo.visual-protocol.v1`.

## Contract

| Field | Meaning |
|---|---|
| `category` | Human label, e.g. `apparel.saree`. **Not** a lookup key |
| `protocolId`, `version` | Stable id (stored on sessions) and semver. `(protocolId, version)` is unique and immutable |
| `status` | `active` or `provisional` |
| `productAttributeSchemaId` | **The key.** Agent 3's `products.attribute_schema_id`, e.g. `headwear.cap.v1`, validated with Agent 3's pattern `^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+\.v[0-9]+$`. `ProtocolRegistry.forSchema(id)` finds a product's protocols; similarity boundaries compare schema ids |
| `views` | Capture views; each `required` or optional, with a purpose |
| `regions` | Product regions and components, with kind (`whole`, `component`, `decoration`, `surface`) and the specialists that may run on them |
| `tasks` | Analysis task → views allowed as evidence (same shape as saree `TASK_EVIDENCE`) |
| `attributes` | Key, vocabulary (`[...]`, `palette` or `presence`), allowed evidence sources, applicable views, region, and optional `productAttribute: { level: product \| variant, key, valueMap }` naming the Agent 3 field a person may promote into. Every image-observable vocabulary value must appear in `valueMap`; `null` marks it not promotable |
| `excluded` | Attributes deliberately out of scope, with the reason |
| `embedding` | Model, version, preprocessing, dimension, levels; `comparableAcrossCategories: false` |
| `verification` | `attributesAcceptedAutomatically: false`, reviewer roles, independent review for evaluation |
| `evaluation` | Status, manifest schema, required metrics |

## Evidence sources

`image`, `merchant_metadata`, `supplier_metadata`, `physical_inspection`. An attribute may list several. Image evidence counts only if `image` is listed **and** at least one applicable view is stored and usable. Validation refuses an attribute that lists `image` without views, or views without `image`.

## Validation (`protocolProblems`)

Refuses: wrong schema, malformed ids or version, duplicate views/regions/attributes, no required view, tasks or attributes citing unknown views or regions, empty vocabularies, an excluded key that is also defined, cross-category embeddings, automatic acceptance. `ProtocolRegistry.register` throws on any problem and on a duplicate version.

## Applicability and the guard

```ts
attributeApplicability(protocol, viewEvidence, metadata) // → standing per attribute, never a value
guardModelOutput(protocol, applicability, modelOutput)    // → proposed | abstained
```

The guard abstains (value `null`, confidence `null`) for: unknown attribute, not observable from images, insufficient image evidence, metadata already provided, cited view not applicable, value outside vocabulary. A surviving proposal keeps the model's confidence labelled `confidenceCalibrated: false`, with `attributeAccepted: false` and `requiresHumanReview: true`. A proposal from a classifier-labelled view carries `view_classification_unverified`.

## Adding a category

1. Write a protocol object (or a DB row, once 09 is applied).
2. Register it; validation runs.
3. Add vocabulary rows (append-only).
4. Create an evaluation manifest and run `evaluateCategory` on synthetic scenarios.
5. Collect authorized photographs and labels until `realWorldReadiness` is `ready`.

No schema change, no new table and no code branch is needed for steps 1–4.
