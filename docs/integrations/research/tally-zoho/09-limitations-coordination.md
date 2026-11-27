# Foundation coordination and remaining limitations

The branch incorporates the `dd2622ab` worker-only credential lifecycle, SQL migration 003 and split web and worker logins. Provider tests and the local seed use `lib/research/testing.ts`. That module delegates lifecycle operations to the standard worker operation queue.

Agent 1's shared OAuth chooser and migration 005 were brought forward from checkpoint `a5bc16e0`, with unrelated logistics code left on its own branch. The chooser keeps a short-lived sealed grant and records the selected organization before persistence. The same foundation supplies the worker connector registry contract. The integrated candidate and the PR branch have distinct verification records. The candidate uses synthetic dispatch and exercises the shared Explorer separately.

The A30 test permits only exact pure Bridge task, parser and builder imports from the Tally host and simulator. Production HTTPS transport lives in the worker host. The operational database connection lives in the Bridge service. The production agent and SQL additions can be reviewed independently from the Explorer fixtures.

## Remaining implementation and verification

- A reviewed Windows research build, test-device enrollment, exact company authorization, Bridge result cleanup and merchant consent are still required. The queue implementation has no dependency on operational refund, print or restart changes from PRs #43/#44. Release integration must preserve those changes.
- Native Tally reports and Tally UDF coverage require product version and authorized sample verification. The collection path carries fields the fixed Export returns. Zoho report access uses UI exports with explicit provenance.
- Books' invoice modification filter is documented. Advancing a durable incremental watermark, exact API costs under throttling, deletion evidence and every regional account entitlement remain unverified. Use the full-scan approach in [history and reports](05-history-reports-documents.md).
- Exact ID masking and continuation with the unified fixture dispatcher may differ from the separately reviewed integrated candidate. The shared source-change signal prevents a changed Tally scan from advancing the last-complete snapshot.
- The shared document contract retrieves one artifact per record. Zoho invoice attachment lists and report selectors need further shared support. Zoho Inventory remains discovery scope.
