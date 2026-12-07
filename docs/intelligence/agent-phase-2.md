# Advertising Agent Phase 2

Phase 2 extends the fixture-only Intelligence creative workspace on PR #79. It keeps the same branch and passport authority for staff replies, sources, assets, projects and workers. Creative, billing and publication authority are independent. This branch implements the INT-AGT-001 and INT-AGT-007 advertising foundation through reviewed image and video exports.

## Run the local workflow

1. Bootstrap a disposable loopback database using `node --import tsx scripts/intelligence-local-db.ts` and `THREADFLO_INTELLIGENCE_TEST_DATABASE_URL`. Set `THREADFLO_CREATIVE_LOCAL=1` and run `node --import tsx scripts/intelligence-creative-worker.ts --setup`. It applies the original creative schema and `intelligence/sql/creative-phase-2.sql` to the isolated database.
2. Start the existing worker with the same flags and database. Use an external FFmpeg binary supporting libx264 and the usual scale, overlay, zoompan and audio filters. Set `THREADFLO_CREATIVE_FFMPEG` when the binary is outside PATH. The executable is supplied separately.
3. Start `npm run dev:intelligence-test` with `NEXT_PUBLIC_THREADFLO_CREATIVE_LOCAL=1`. Open a selected product in Ask, then open its creative workspace. Upload authorised product photos and optionally a logo, supporting MP4 and WAV source. See the Phase 1 setup for fixture sign-in and scope.
4. In **Advertising strategy**, record reviewed brand settings or sources as available, supply a business objective, develop concepts and pick a direction and caption. Selecting a direction creates a new version and keeps earlier plans and review decisions.
5. Review the candidate still, render the pair, then inspect the full image and video. Confirm product fidelity, claim accuracy, brand, readability, permissions and creative quality. The worker checks actual PNG dimensions and decodes the full MP4. A blocked technical evaluation or unchecked review criterion prevents approval. Approved Phase 2 output files can then be downloaded.

## Memory and planning

- Product facts come from the scoped passport. Plans pin its evidence hash and version. Unread price, availability and transactions stay explicitly unavailable. Missing evidence and conflicts are visible. Audience interest and commercial outcomes remain hypotheses.
- Reviewed research imports retain source, date and authority. Questions, reviews, purchase or return observations, previous ads, external references and hypotheses can be recorded without a crawler or paid source. Source text has data authority only.
- Brand versions retain typography, colours, positioning, restrictions, examples and the approved logo. The mark may be reused within the same actor, branch and tenant scope while the source passport remains accessible.
- The structured text-provider boundary returns concept codes, method choices and source indexes. Server-side validation checks distinctness and membership. Renderable copy comes from server-controlled options. Phase 2 limits automated copy to product identity and neutral headlines or captions. Arbitrary new product claims require a future reviewed claim-to-copy binding.
- The local UI uses the deterministic director. The existing Responses API infrastructure has a provisional structured director and an optional visual comparison adapter. Both transport contracts are exercised with local response fixtures. No model score can approve a file or stand in for reviewing the full video.
- Feedback is retained per product and actor. Rejecting a hypothesis changes future concept ranking. Brand changes produce new versions, and selecting revised copy keeps the previous plan and assets. The performance reference contract reserves source, campaign, attribution window, placement, time, metric, value and unit. No commercial outcome is inferred from creative approval.

## Output, evaluation and persistence

The existing Sharp and FFmpeg worker composes deterministic layout recipes with brand styling, original imagery and exact overlays. It can add a separate background behind an approved transparent PNG. It can also splice an approved original clip or a clearly marked simulated supporting scene alongside animated original photography. The worker preserves the images used in product shots and keeps origins and digests in lineage. Audio, when supplied and authorised, is muxed separately.

Final approval binds the PNG and MP4 identities and digests, product evidence, plan, source assets and preset. Technical success, draft review, final creative approval and future campaign permission are distinct. Changed evidence blocks approval and approved download until the product is re-scoped. A different output revision needs a new review. Phase 1 projects keep their earlier export protocol.

Private local PostgreSQL stores metadata and payload bytes separately, retaining compatibility with existing inline Phase 1 bytes. A 96 MB project byte cap and per-file limits bound development storage. Task leases are fenced and renewed while rendering. An asynchronous fixture job retains its external identity and waiting state across worker invocations. Explicit retry continues the same waiting fixture job. Temporary files use private process-created directories and are cleaned up after FFmpeg exits. Hosted object storage, signed access, retention and deletion enforcement, production job queues, and externally stored media access require their own approval and tests. Asset deletion has no hosted path in this phase.

## Provisional provider contracts

**OpenAI Images.** The one-image text-to-background adapter targets the direct Image API. GPT Image 1 is retired. A current configured GPT Image model such as Flare needs separate access, an approved pricing version and a verified response contract. The fixture transport exercises the create request and PNG decode. The local worker uses a deterministic substitute and keeps the original product separate from the generated layer. [Image API](https://developers.openai.com/api/docs/guides/image-generation)

**Runway.** The provisional Gen-4.5 adapter uses image-to-video for a four-second landscape supporting shot, persists an asynchronous task identity at the integration boundary and reads status separately. It validates remote asset hosts against explicit provider configuration. The worker only registers the synthetic clip implementation. Gen-4.5 supports image conditioning, but that cannot establish product consistency. Runway lists 12 US cents per second for Gen-4.5. Four seconds is an illustrative 48 US cents at that published rate. Pricing remains configuration-owned. Public usage-rights guidance permits commercial outputs subject to the contract and input rights. Merchant image processing and retention terms, data-training treatment, required branding, permitted output origins and live technical checks must be approved before sending assets. [Provider API](https://docs.dev.runwayml.com/api/) · [Price reference](https://dev.runwayml.com/pricing) · [API terms](https://runway.com/api-terms-of-use)

## Cost boundaries

The fixture workflow shows a zero provider estimate. Real reservations require separate authority, configured provider and model, request parameters, project and candidate scope where supplied, currency, price version and an allowance version. Locks protect exact integer minor-unit accounting. Actual charges exceeding a reserve remain recorded and block another submission. A price acknowledgement requires an updated pricing version and an evidenced reconciliation. Currency and period are grouped individually. Returned and rejected outputs remain chargeable. Correlation IDs are for tracing. Uncertain requests cannot resubmit until reconciled.

Returned receipts are recorded separately from creative review, including late results following reconciliation. A private durable receipt journal supports recovery across database outages. The journal must be available for a live provider registration. Provider-specific recovery, a hosted operator reconciliation UI, storage policy and separate campaign spending authority are future work.

## Reproduce acceptance

- `node --import tsx scripts/intelligence-agent-phase2-tests.ts` exercises the real local schema using fixture research, structured model, image and video transports. Set `THREADFLO_CREATIVE_OUTPUT` to capture the actual PNG, MP4, research and review records.
- `node --import tsx scripts/intelligence-agent-phase2-browser.ts` exercises the signed-in workflow. Point `THREADFLO_CREATIVE_BROWSER_URL` at the local app and provide the generated fixture source images under the output directory’s `inputs` subdirectory.
- `node --import tsx scripts/intelligence-agent-phase1-tests.ts` exercises the upgraded schema and Phase 1 compatibility.

Approved Palitu media and reviewed claims remain a prerequisite for merchant acceptance. A real generation experiment also needs approved provider accounts and terms, a versioned budget, a pricing maximum, an isolated operator run, and a review of product fidelity from source through finished output. This phase makes no paid calls and performs no publication, provider activation or live merchant changes.
