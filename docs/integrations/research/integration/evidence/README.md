# Local acceptance evidence

- `pipeline-before-final-ui/results.json` is the unchanged full local run: **23/24 PASS**, including its original Explorer failure and logs.
- `explorer-final/results.json` is the later successful actual seven-provider UI/worker run. `cross-provider-results.json` preserves exact comparison/run/record/version evidence.
- `focused/provider-receipts.log` is the later **15/15** Tally/Zoho receipt/callback rerun.
- `focused/credential-isolation-regional-secrets.log` is the later **45/45** foundation rerun, including regional client-secret isolation.
- `acceptance-aggregate.json` maps the **24 passing local suite categories across those invocations**. It is not a modified all-green pipeline result and makes no remote CI claim.
- `explorer-summary.json` extracts per-provider counts, observed processing states, zero-version unchanged imports, source changes, checkpoint recovery and disconnect checks from the original successful browser JSON.
- `source-snapshot.json` records SHA-256 hashes of the current relevant source/configuration before final publication. Suite runs span successive revisions; the snapshot is neither a commit ID nor proof that every suite used identical bytes.
- `screenshots/` contains four inspected, unedited screenshots from the successful local run. The original `all-seven-authorized-accounts.png` showed the report-enrollment tab rather than seven visible account rows and was intentionally not mislabelled or bundled as that proof.

Only synthetic evidence is included. No database data directory, fixture private-key file or raw stack log is bundled. Remote CI links must identify the actual published commit and run separately.
