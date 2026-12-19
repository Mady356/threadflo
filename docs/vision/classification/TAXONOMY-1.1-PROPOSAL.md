# Cap taxonomy 1.1.0 · proposed, not evaluated

[Complete machine-readable proposal](../../../lib/vision/category/taxonomies/cap.v1.1.proposed.json). All 58 field definitions, sources, values, ownership, aliases and business uses are retained. [Readable field catalogue](TAXONOMY.md) applies with the following explicit change:

| Attribute | 1.0.0 frozen values | 1.1.0 proposed values |
|---|---|---|
| `cap.visor.shape` | flat, curved, short_bill, none, other | flat, curved, none, other |
| `cap.visor.length` | short, regular, long | unchanged; independent of curvature |

A short brim may be flat or curved. The original mutually exclusive question conflated these axes. `short_bill` is a **terminology alias** for relative length, not an automatic migration of historical answers. A historical `short_bill` answer cannot establish its curvature; retain it in its original taxonomy context and review it if a current curvature is needed.

This proposal was created after evaluating the frozen run. It is not substituted into the 243 requests, receipts, scores or existing runtime pin, all of which remain on 1.0.0. It has no accuracy claim. Register a new question/protocol version, validate compatibility and freeze a new labelled evaluation before activating it. Historical schemas keep the legacy enum value so existing evidence remains readable.
