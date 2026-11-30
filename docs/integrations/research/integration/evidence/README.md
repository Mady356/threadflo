# Local acceptance evidence

- `pipeline-before-final-ui/results.json` is the unchanged full local run: **23/24 PASS**, including its original Explorer failure and logs.
- `explorer-final/results.json` is the later successful actual seven-provider UI/worker run. `cross-provider-results.json` preserves exact comparison/run/record/version evidence.
- `focused/provider-receipts.log` is the later **15/15** Tally/Zoho receipt/callback rerun.
- `focused/credential-isolation-regional-secrets.log` is the later **45/45** foundation rerun, including regional client-secret isolation.
- `acceptance-aggregate.json` maps the **24 passing local suite categories across those invocations**. It is not a modified all-green pipeline result and makes no remote CI claim.
- `explorer-summary.json` extracts per-provider counts, observed processing states, zero-version unchanged imports, source changes, checkpoint recovery and disconnect checks from the original successful browser JSON.
- `source-snapshot.json` records SHA-256 hashes of frozen relevant source/configuration. Every listed file matches source merge commit `592ca970c6662390a0ecd6b589727242fcc4c888`; the evidence publication follow-up changes docs/artifacts only. Suite runs span successive revisions; this is not proof that every suite used identical bytes.
- `screenshots/` contains four inspected, unedited screenshots from the successful local run. The original `all-seven-authorized-accounts.png` showed the report-enrollment tab rather than seven visible account rows and was intentionally not mislabelled or bundled as that proof.

Only synthetic evidence is included. No database data directory, fixture private-key file or raw stack log is bundled. Remote CI links must identify the actual published commit and run separately.

Postmerge focused evidence: `postmerge-oauth-security.log` (18/18), `postmerge-fixture-boundary.log` (6/6), `postmerge-connector-security.log` (7/7), and `postmerge-collection-hardening.log` (11/11) are in `focused/`. The last run used the final merged source and includes contradictory same-page duplicate handling.
