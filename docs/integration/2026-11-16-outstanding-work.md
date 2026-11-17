# Outstanding work consolidation

Reviewed on 16 November 2026 against GitHub main `435ead7`.

## Included work

- Reviewed HSN/GST profiles, effective-dated apparel calculations, immutable Sales tax snapshots, invoice numbering, historical return allocations and bulk inventory photo sharing from `codex/hsn-gst-inventory-sharing`.
- Personal drafts, branch-authorized recorded purchases and Sales/Production records, protected attachments and foreground list refresh from `codex/store-record-sharing`.
- Final grouped Job Receive, calculated consumption and returned-material display from `origin/codex/final-job-receive`.
- Vision evidence binding, review/fallback boundaries, caching and specialist readiness from `codex/vision-intelligence-foundation` and `origin/design/intelligence-vision-specialists-foundation-20261106`.
- Internal Living Map graph, operator-only metrics and immutable outcome assessments from `feature/living-map-phase1`.
- GST eligibility calculations and tests from `origin/feat/gst-compliance-and-document-eligibility-20261116`.
- Repository working context from `origin/codex/notion-brain-handoff`.
- Local Jev experiment source, mocked evaluations, product/design context and intentional preview settings. The experiment reports zero real photographs and blocked provider evaluation.

Every outstanding local and fetched remote branch tip is reachable from this integration. Earlier completed branches were already included in main. The old vision stash was checked against the consolidated tree. Four files match exactly, and the remaining ignore rules, test commands and benchmark tests retain the newer main implementation.

## Integration corrections

The effective-dated approved profiles remain checkout's tax authority. Historical purchase and sale rates support review. The standalone GST calculator and document eligibility tests remain available independently. Catalogue rows expose whether classification review is required. The earlier `THREADFLO_STRICT_GST_VALIDATION` staging flag is superseded by checkout's mandatory approved-profile checks.

GST keeps migration 087 and record visibility keeps 088. Living Map moves from its colliding 087 filename to 089, including graph evidence, tests and documentation references.

A verified regular selling registration is required for consumer invoices as well as registered-recipient invoices. Missing, mismatched, composition, malformed and future-dated registration reviews are rejected before issuing.

Combined inventory screens retain both bulk-sharing controls and refresh. Sales retains both the private-draft checks and server tax calculation.

Additional review fixes cover exact e-invoice turnover thresholds, historical/future dates, the inclusive reporting deadline, cumulative penny allocation and invalid numeric discounts. The turnover boundary follows [notification 10/2023](https://gstcouncil.gov.in/node/4365). The deadline follows the [IRP reporting advisory](https://einvoice6.gst.gov.in/content/revised-time-limit-for-e-invoice-reporting-for-businesses-with-aato-of-%E2%82%B910-crores-above/).

The two older photo-sharing regressions now expect the established item-code/role filenames. Their ordering, isolation, MIME and size assertions still run.

Legacy upload reads now require the creator's saved draft or a published purchase/product link with current access. Files with no verifiable owner or published link return a missing-attachment result and require reattachment. A regression covers creator privacy, unlinked files, unpublished purchases, tenant separation and branch revocation.

## Validation

- Complete application TypeScript and production build passed, including 275 generated pages. The build retains the existing image and hook lint warnings.
- The complete SQL chain through 089 applied to a fresh local PostgreSQL database. The fixture supplies local auth/storage scaffolding and a pgvector stand-in.
- Two-account SQL regression passed with all migrations together. Draft visibility filters precede pagination and counts, foreign draft mutation is refused, and confirmed/received records remain accessible to authorized colleagues.
- Connected GST confirmation passed against PostgreSQL, covering profile review, current catalogue classification, server tax, serial allocation, lost-response replay and IRP-required holds.
- GST calculation/eligibility, retail Purchase/Sales/Production, grouped final Job Receive, Living Map unit/database, vision foundation/specialist readiness and mocked Jev tests passed.
- Capture contracts/migrations, Smart Capture, model-stage publication, model-process recovery, model-improvement boundaries, retained visual evidence and independent-worker leases passed.
- Purchase source, screen-specific performance, sharing v2, photo-share authorization, cache, filename and bounded-download regressions passed.
- Intelligence unit/planner, Explore/Map PostgreSQL and proposal/workspace regressions passed.
- Bridge 62 service checks, SQL bootstrap/identity/shop orchestration, Zoho and accounting checks passed. Four desktop security/version tests and all five desktop renderer fixtures passed.
- Communications, operational security/onboarding, observability and 36 design-review checks passed.
- Actual application browser fixtures passed at phone and desktop sizes for selection, sorting/filtering, labelled individual downloads, cancellation, Item Master and Sales GST. Product manifest/private-photo requests separately passed with a real local fixture database.
- Whitespace validation passed. Generated Next configuration paths, Finder files, bytecode and nested worktree/dependency directories are excluded from this integration.

## Migrations to apply

For a database already migrated through 086, apply these files in order.

1. `supabase/migrations/087_reviewed_gst.sql`
2. `supabase/migrations/088_store_record_visibility.sql`
3. `supabase/migrations/089_living_map_outcome_assessments.sql`

A database behind 086 also needs its missing earlier migrations in numeric order. The hosted migration history was not available during this review. Check the installed versions before applying SQL.

```sql
select version
from supabase_migrations.schema_migrations
order by version;
```

If the old Living Map version 087 has already been installed, reconcile its migration-history identity with 089 before applying the GST version 087. The two former 087 files implement different schemas.

Deploy the application and GST migration together. Before enabling merchant invoicing, configure the selling registration, legal address and GSTIN, review Item Master classifications/effective dates, verify turnover history where applicable, and reserve the new invoice series. Details are in [the reviewed GST rollout](../REVIEWED_GST.md).

IRP-required invoices remain held pending verified registration. Portal submission, signed IRP acknowledgement/QR ingestion, live accounting acceptance and physical printer acceptance retain their separate rollout requirements.

The Notion connection was unavailable. Current HQ decisions for GST, account sharing, final Job Receive and vision could not be independently checked. This consolidation follows the existing repository requirements, branch evidence and the user's authorization in this chat.
