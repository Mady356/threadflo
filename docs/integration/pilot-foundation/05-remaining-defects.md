# Remaining defects

No open TypeScript error, lint error, or production-build error was left on `81db5b7f`. The items below are records for the named owners. This integration did not redesign them.

## Agent 1 — Connect

The fresh collector container on this image exits idle when `research.sync_schedules` is empty. The documented 130-observation session was a seeded run on `dc38f031`, not a property of an empty schema-20 database. A repeatable seed for that session is not in the compose command. This run therefore proves image start, schema 20, the Connect marker, synthetic fixtures, blocked provider egress, and process exit 0. It does not prove a new observation count.

`research.observations` is not the storage name. A later count has to use the real run and evidence relations (`research.import_runs` and the evidence tables created by `001` and `018`).

## Agent 2 — canonical

`lib/canonical/registry.ts` still records baseline `97dbef19` and Connect checkpoint `647ff7a7`. The code on this branch includes Connect `d6a0ac22` and canonical `e2cf9cf4`. `scripts/canonical/architecture-verification.ts` still requires the captured fixture commit to be `647ff7a7`. Those pins were left as historical capture facts. Updating them is a canonical-record change, not a silent rewrite.

Projection behavior used by the provider worker is the published 1.1.0 rule: equal source time on the same record is `lineage_version`, not an ambiguous pointer. Report code still withholds a sellable quantity when the quantities conflict.

## Agent 5 — provider normalizers

Acceptance follows that projection rule. Both stock quantities remain a conflict, `ambiguousCurrent` is empty, and inventory health stays `insufficient_evidence` with `availableToSell` null. The check title now says that. Golden figures were not changed.

#59's merge of Connect `647ff7a7` is superseded on this branch by `dc38f031` and `d6a0ac22`. Normalizer code was kept. It was not used to replace those later Connect files.

## Not assigned as a new defect

`npm run test:sales:connected` without `THREADFLO_SALES_TEST_DATABASE_URL` is the existing guard. Use `operational-integration`.

`verify-v3-parity.mjs` does not execute the app. A live browser pass is still outstanding if a later agent needs one.

Lint reports 181 warnings, 0 errors, including existing `<img>` and hook-dependency warnings. They were not introduced as errors and were not suppressed.
