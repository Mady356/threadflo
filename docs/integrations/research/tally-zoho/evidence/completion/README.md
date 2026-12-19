# Completion evidence

All executions used synthetic providers, disposable loopback databases, and absent or synthetic app credentials. No hosted migration, live merchant connection, Windows pairing, deployment or remote CI acceptance is claimed here.

## Separate executions

| Execution | Measured result | Source scope |
| --- | --- | --- |
| [Original combined pipeline](pipeline/results.json) | 19/19 categories PASS in one invocation, including standard worker Explorer, TypeScript, lint and four existing operational regression groups | Before the final three experiment guards for absent bill values, unknown batch closing quantities and unknown batch movement. The pipeline's experiment suite contained five checks. This is not a 19-suite rerun of the final guards. |
| [Final experiment follow-up](focused/experiments-eight.log) | 8/8 PASS | After all three unknown-value guards. |
| [Final provider follow-up](focused/provider-seventeen.log) | 17/17 PASS | Updated financial evidence expectations and every registered Zoho region. |
| [Final TypeScript follow-up](focused/typescript.log) | Exit 0, zero diagnostics, as observed by the executing root agent | Updated source; an empty stdout/stderr file alone is not the exit-code proof. |
| [Remaining operational acceptance](operational/results.json) | Full 192-migration schema installed; integrated Zoho PostgreSQL assertions PASS; Zoho browser 3/3; desktop UI fixtures 5/5; policy/version 4/4 | Separate local workflow reproduction after the focused financial corrections. |

The final reviewed code is pinned in [source-snapshot.json](source-snapshot.json) to `5d51d40ec659d896113124902f9c3369795a2b46`. The follow-up source bytes match that commit. Execution metadata and original log paths are retained in [manifest.json](manifest.json); copied logs are unchanged. Artifact digests are in [artifact-sha256.json](artifact-sha256.json).

## Explorer scope

[The complete Explorer result](explorer/results.json) records four connections established through normal controls and a separate collector: synthetic Storefront, synthetic Ledger, Tally Bridge and Zoho Books India. Only researchers, tenants, grants and a synthetic business binding were bootstrapped; no provider connections or source records were preseeded. It measures queued/running imports, native record/version inspection, profiles, unchanged rescans, source edits and unchanged edited rescans, original multi-page recovery, Tally/Zoho durable checkpoint recovery, comparison, CSV original bytes, a Zoho original bill attachment with download checksum, and disconnect refusal. Page errors and attempted external browser requests are both zero in this instrumented research flow. Zoho account choices are opaque IDs originating in the authenticated two-organization fixture grant.

The three retained images show [Tally native evidence](explorer/tally-bridge-native-record.png), [Zoho bill-original retrieval](explorer/zoho-bill-original.png), and [the mobile disconnected state](explorer/foundation-mobile-disconnected.png). Other screenshot names in the untouched Explorer JSON refer to the original local output directory and are not bundled. The mobile capture is scrolled to the provider table; it is not a first-viewport redesign review.

The Browser plugin was unavailable. Local browser validation used installed Chrome through Playwright, with temporary configuration/preload for the existing operational/desktop suites; repository browser configuration was not changed for those runs. The additional operational browser checks are not instrumented with the research flow's external-request counter. Operational shell 503 responses during research Explorer acceptance are expected without an operational app database; post-disconnect import attempts intentionally return409.

## Reproduction and limits

From the completion checkout, `npm run test:research:ci` runs the 19-category pipeline on the current source. The registry selects five provider categories: provider contract/integration, accounting fixture composition, production transport quarantine, experiment evidence, and Tally consistency. The research workflow runs on stacked PR bases. The Zoho workflow separately installs the full schema, renames the disposable database to its guarded Zoho name, runs `test:zoho:db`, three browser tests and desktop checks.

Full-schema acceptance uses the existing local auth/storage scaffolding and a `real[]` stand-in for pgvector, exactly as the workflow loader does; it is not hosted Supabase evidence. The four Tally consistency checks are in the original combined run; the later financial changes do not alter its adapter/runtime paths. No native source was changed in this completion. The earlier 20-test Rust result belongs to historical provider source `8b0fbc7c97b3620b005021ec2c137e19d2bbe454`; Rust was not recompiled or rerun here. Source checksums do not turn that historical result into a new run.

Private keys, database state, raw Next server logs, credential envelopes and temporary bundles are excluded. Owned local PostgreSQL/Next processes, databases, generated Next files and desktop build output were cleaned up or restored. Production Tally HTTP routes remain quarantined and the live worker connector remains unregistered pending an independent verifier and the separate release review. This bundle does not approve report access, provider plan entitlements, real scope proof, merchant data authority, or live use.
