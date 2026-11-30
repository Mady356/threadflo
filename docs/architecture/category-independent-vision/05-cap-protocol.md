# 05 — Preliminary cap protocol (`cap-v0@0.1.0`, provisional)

Drafted from the audit's taxonomy (post-consolidation/06 §3) **without any merchant photographs**. Treat every vocabulary as a draft until reviewed against real, authorized catalogue images.

## Views

| View | Required | Why |
|---|---|---|
| `front` | **Yes** | Ordinary listings almost always have it. Silhouette, front decoration, colour |
| `side` | No | Crown profile, visor curve, mesh back |
| `rear` | No | Closure, rear decoration, mesh back |
| `top` | No | Panel seams |
| `interior` | No | Sweatband, labels. Labels are metadata, not identity |
| `detail` | No | Decoration technique, decoration similarity |

Only `front` is required so that existing ecommerce photographs remain useful. What a front-only listing cannot support is reported as `insufficient_image_evidence`, with the views that would help, instead of demanding a photo shoot.

## Regions

`whole`, `crown`, `visor`, `closure`, `decoration`, `interior`. Specialists: SAM on `whole`; masked CIELAB colour and DINOv2 region features on components; a decoration-similarity gallery (the motif gallery mechanism) on `decoration`.

## Attributes

| Attribute | Vocabulary (draft) | Sources | Views that can show it |
|---|---|---|---|
| `cap.silhouette` | baseball, snapback, trucker, dad_cap, fitted, five_panel, bucket, beanie, visor, other | image, merchant | front, side |
| `cap.crown.profile` | high, mid, low | image, supplier | side |
| `cap.crown.structure` | structured, unstructured | image, supplier | side, front |
| `cap.panel_count` | 5, 6, 7, 8, other | image, supplier | top, rear |
| `cap.visor.shape` | curved, flat, pre_curved, none | image | side |
| `cap.closure` | snapback, strapback_fabric, strapback_leather, hook_and_loop, buckle, fitted_elastic, none | image, merchant, supplier | rear |
| `cap.colour.primary` / `.secondary` | hex palette (photographic) | image | front, side, rear |
| `cap.mesh_back` | presence | image, supplier | side, rear |
| `cap.decoration.presence` | presence | image | all exterior |
| `cap.decoration.placement` | front, left_side, right_side, rear, visor, multiple | image | all exterior |
| `cap.decoration.technique` | flat_embroidery, puff_embroidery, print, patch_woven, patch_leather, rubber_pvc, other | image, supplier | detail |
| `cap.logo.presence` | presence | image | all exterior |
| `cap.material` | cotton_twill, polyester, mesh, wool, corduroy, denim, nylon, acrylic_knit, other | **supplier, merchant, inspection only** | none |
| `cap.size` | one_size_adjustable, s_m, m_l, l_xl, fitted_numeric, other | **merchant, supplier only** | none |
| `cap.fit` | adjustable, stretch_fit, fitted | **merchant, supplier only** | none |

**Excluded:** brand identity, licensed team, authenticity. Logo *presence* is visual; whose logo it is, is a commercial and IP claim for a person.

## Observable versus supplied

Visually observable from ordinary listings: silhouette, colours, front decoration presence and placement, logo presence. Observable only with extra views: crown profile and visor shape (side), closure (rear), panel count (top/rear), technique (detail). Never from photographs: material (except the separately modelled mesh back), size, fit. Metadata, when present from an allowed source, takes precedence and the image answer is not asked for.

## Known weaknesses to test with real images

- Snapback vs fitted from a front shot (closure decides it).
- Structured vs unstructured from a single angle.
- Flat vs puff embroidery from a listing-resolution photograph.
- Two-tone detection under studio lighting; colour names stay the merchant's variant option.
- Interior/label photographs may contain brand and size text; they are not used for identity.
