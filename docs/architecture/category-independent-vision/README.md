# Category-independent vision

Branch `feature/category-independent-vision`, based on the canonical checkpoint `2aae4e0d` ([pull request 56](https://github.com/Mady356/threadflo/pull/56)), which sits on the audit ([pull request 54](https://github.com/Mady356/threadflo/pull/54)) and the consolidated application ([pull request 53](https://github.com/Mady356/threadflo/pull/53)).

Nothing here is merged, deployed, applied to a migration chain, trained, or run on merchant data. The Threadflo Brain vision documents were not consulted from this session (the canonical branch recorded the Brain returning HTTP 500); the repository's `docs/vision/` and audit 06 were the sources.

## In one paragraph

Threadflo's vision stack (SAM segmentation, DINOv2 embeddings, colour extraction, capture sessions, region specialists, similarity, human review, promotion and evaluation) was already mostly category-neutral. What tied it to sarees was vocabulary: view names, region names and task lists hardcoded in TypeScript and in database CHECK constraints. This branch moves that vocabulary into **versioned visual protocols**. `saree-v1` is the existing protocol, read from the live constants so it cannot drift. `cap-v0` is the first new, provisional protocol. Around them sit four small, tested pieces: an evidence guard that refuses to let a model state attributes a photograph cannot show, an admission contract for product photographs Connect has already retrieved, category-bounded similarity that never implies commercial identity, and an evaluation framework whose synthetic results are labelled as such.

## Documents

| # | Document |
|---|---|
| 01 | [Shared architecture](01-shared-architecture.md) |
| 02 | [Existing infrastructure reused](02-existing-infrastructure-reused.md) |
| 03 | [Protocol registry](03-protocol-registry.md) |
| 04 | [Saree compatibility](04-saree-compatibility.md) |
| 05 | [Preliminary cap protocol](05-cap-protocol.md) |
| 06 | [Product-image ingestion contract](06-product-image-ingestion.md) |
| 07 | [Visual similarity](07-visual-similarity.md) |
| 08 | [Evaluation plan and results](08-evaluation.md) |
| 09 | [Migration proposals](09-migration-proposals.md) |
| 10 | [Agent handoff](10-agent-handoff.md) |
| 11 | [Remaining decisions](11-remaining-decisions.md) |

## Code

| Path | What |
|---|---|
| `lib/vision/category/protocol.ts` | Protocol type, validation, registry, applicability, model-output guard |
| `lib/vision/category/saree.ts` | `saree-v1`, derived from `capture-session.ts`, `region-geometry.ts`, `motif-promotion.ts` |
| `lib/vision/category/cap.ts` | `cap-v0`, provisional |
| `lib/vision/category/product-images.ts` | Admission, dedup, quality, view assignment, coverage report |
| `lib/vision/category/similarity.ts` | Category- and space-bounded product comparison |
| `lib/vision/category/evaluation.ts` | Category evaluation metrics and real-world readiness |
| `lib/vision/category/fixtures/cap-eval-manifest.synthetic.json` | Ten fictional cap scenarios |
| `docs/.../sql/001_vision_protocols.draft.sql` | Draft migration, not in `supabase/migrations` |

## Verification

```bash
npm run test:vision:category       # 25 synthetic checks
npm run test:vision:category:sql   # 10 checks on a throwaway local Postgres 17 cluster
npm run test:canonical             # 29 canonical checks, unchanged
```

Existing saree suites run unchanged: `vision-capture-session-tests.ts`, `vision-phase3-tests.ts`, `vision-phase6b-tests.ts`. No existing file under `lib/vision`, `lib/visual-decomposition`, `workers/ai` or `supabase/migrations` was modified.
