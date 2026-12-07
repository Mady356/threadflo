# Live knowledge activation and connected engineering

## Authority and activation audit

| Surface | Verified in this phase | Remaining activation |
| --- | --- | --- |
| Brain 00, 06 and 08 | Authorized Google Drive reads. Chapter 08 is native tab `t.0`. It returned a document revision and 405 body elements. Twenty top-level paragraphs contained multiple runs. | App refresh needs an authorized Google Docs read credential. The connected Drive credential stays within its connector. |
| Brain decision writes | No designated decision-write section was present in the live tab. Dry-run tests exercised an exact founder grant, guarded write, failed synchronization, retry, conflict and lost acknowledgement. | Review UPD-01 impact, prepare the designated section and authorize the exact record separately. Live write and readback remain unverified. |
| Historical decisions | Chapter 08 source passages for MAP-001 and DEC-010 were projected with verbatim accepted wording and scoped to Observability. The index preserves the source link, approval evidence, native read revision and stable wording revision. | Additional decisions require a defensible mapping and explicit source evidence. No historical goal receipt was tied to either exact wording revision. Visual, implementation and deployment approval remain separate evidence. |
| Shared sessions | Same private SQLite ledger, distinct synthetic founder accounts, separate component access, immutable session and note versions, optimistic conflict and reconnect. | No protected cross-device route was verified. The app and existing MCP service remain loopback-only. |
| ChatGPT | Existing tool contracts were examined. No active Threadflo connection was available through the workspace connection inventory. | Workspace-admin custom MCP access, a verified included private transport and individual scope mapping. |
| Codex | Local MCP clients read exact saved decisions and handoffs. The installed app-server account probe returned `subscription_unverified` with zero model turns. | Confirm a signed-in included allowance and ensure paid overflow and automatic top-ups are disabled before starting execution. |
| Engineering | Original handoff stayed paused with zero execution budget. A separate founder confirmation created a scoped Engineering Goals record with governed paths, required checks and no attempts. | Live discovery and further plan approval remain conditional. Existing TF-13 evidence covers its historical source revision and verification only. |

Brain remains the product authority. Chapter 06 and the Engineering Control Plane govern implementation permissions. The existing proposal and sync lifecycle remains for new decisions. The component index refreshes on request and carries an explicit last-checked timestamp. A fresh source read is required when a handoff uses an indexed decision. Changed wording, missing anchors, supersession and changed source baseline stop the corresponding transition. Existing handoffs retain their frozen context. Local workers watch the cached authority state and pause on detected changes. External edits become observable when the source is refreshed at an operator or engineering boundary.

[Brain 00](https://docs.google.com/document/d/1YJcXg9jdMko023ch7i19knzE3bJD23Fq41-rgWt_Q7c/edit) · [Brain 06](https://docs.google.com/document/d/1Ac4df_gKVuB_nLcQtbIlLv1iwHM8i5XcG5MEvbXoGRI/edit) · [Brain 08](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit) · [Historical TF-13 acceptance](../engineering-v1-local-integration/README.md)

## Brain read and authorized write setup

1. Use the existing private local engineering configuration. Inject a short-lived authorized Docs read token as `THREADFLO_BRAIN_READ_TOKEN` and use **Check Brain** from the component inspector or scoped session. The request reads only Chapter 08. Verify the detected records and checked time.
2. An authorized operator can validate an existing Drive connector capture offline with `node --import tsx scripts/brain-decision-index.ts /absolute/private-capture.json --inspect`. Use `--cache` with the existing private state directory to show the captured projection labeled as a snapshot. Keep the source capture private. The installer accepts both native nested tabs and flattened tabs returned by the Drive connector.
3. For an approved live write, review the affected native records under UPD-01. The authorized editor must place a unique `Threadflo Control Room decision records` marker at the end of Chapter 08 in tab `t.0`. Keep the designated tail in normal-text paragraphs. Configure the existing editor identity with `THREADFLO_BRAIN_MODE=brain`, `THREADFLO_BRAIN_TAB=t.0`, and the short-lived `THREADFLO_BRAIN_EDITOR_TOKEN` in the private local server environment.
4. Approve the exact wording, then use **Review exact Brain write** and **Authorize exact Brain write** as separate actions. The guarded write preserves prior content and confirms the same record through readback. The decision remains pending if authorization is absent or the source cannot verify it. Recheck the current Brain and retry the same record after recovery. Fixture approvals cannot target the live Brain.

The native adapter accepts the designated tab only, requires the document revision, and refuses ambiguous, nonterminal, or suggested write sections. Source wording revisions are hashed separately from Google Docs' editor-scoped document revision so unrelated formatting or edits do not silently change pinned requirements. Source text or missing evidence is only projected within its reviewed scope. [Google Docs revision-guarded writes](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate) · [Docs API usage and pricing](https://developers.google.com/workspace/docs/api/limits)

## Shared clients

Use the existing scoped bearer setup in the [PR #78 runbook](../shared-sessions/README.md#scoped-client-setup). Each human uses their own founder identity. For a local Codex session, register the existing STDIO command `node /absolute/checkout/scripts/scoped-session-mcp.mjs` with a scoped client token injected privately. Use `list_sessions`, `read_session`, and `read_goal` to retrieve the selected context and exact goal. The last tool includes the path ceiling and required checks when a separate transition exists. Plan approval stays in Engineering Goals.

For ChatGPT, check existing workspace custom MCP permissions and Secure MCP Tunnel availability before enabling connectivity. An existing Platform tunnel needs association with the target ChatGPT workspace, Tunnels Read + Use for its user, an authorized runtime key for the tunnel transport and verified addressability of the private STDIO server. The tunnel runtime key serves transport only. Do not use it for model inference. Configure an individually authorized narrow client principal and session scope behind the existing local service. In ChatGPT on the web, open Plugins, select Add custom MCP server, choose **Tunnel**, select the authorized tunnel, configure authentication, then review scoped tool discovery and a read/write test with the signed-in founder. An unattended tunnel and public forwarding are outside this acceptance. A shared connector must map each authenticated user to their own permissions. [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [Add custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server)

## Engineering transition

Prepare the ordinary handoff, attach an in-scope registered finding, and review the exact repository baseline, allowed path ceiling and tests. Confirm the separate transition as an authenticated engineering founder. Its new goal stays paused at discovery. The source handoff remains an immutable zero-budget record. Production has no supported origin in this policy. A stale baseline, stale decision, altered scope or mismatched review prevents transition.

A separate discovery action in Engineering Goals is required. Before enabling it, confirm the subscribed account has an included allowance and paid overflow or automatic top-ups are disabled. Only for that verified local supervisor, set `THREADFLO_ENGINEERING_INCLUDED_ONLY=1`. Before every connected model turn the existing app-server checks the signed-in account, valid Codex usage window, and absence of usable paid credits. Missing or unverified allowance stops before inference. Existing plan approval, file fences, verifier requirements, independent review and separate delivery authorization remain in force. No supervisor or unattended agent was started for this acceptance.

## Reproduction

Use existing Node and Chromium. Use the isolated synthetic auth gateway and private state directory, with the two synthetic IDs explicitly allowed as engineering founders and the PR #78 fixture client grants. Cache the sanitized direct Drive capture copy in that fixture before opening the app. Ordinary operator denial remains covered by prior controls.

```sh
node --disable-warning=ExperimentalWarning --test scripts/engineering-control-plane/control-plane.test.mjs scripts/engineering-control-plane/phase2/phase2.test.mjs scripts/engineering-control-plane/phase3/phase3.test.mjs scripts/engineering-control-plane/phase4/phase4.test.mjs
node --disable-warning=ExperimentalWarning --import tsx --test scripts/{connected-engineering-tests,scoped-session-tests,living-map-component-workspace-tests,living-map-linked-engineering-tests}.ts docs/release/engineering-v1/{readiness-witness,conflict-order-witness,cumulative-witness}.ts scripts/engineering-workspace-fixtures/*.test.ts
npm run test:control-room && npm run test:living-map && npm run test:living-map-metric-reads && npm run test:engineering-context
THREADFLO_ENGINEERING_ORIGIN=http://127.0.0.1:3720 node scripts/connected-engineering-browser-tests.mjs
THREADFLO_ENGINEERING_ORIGIN=http://127.0.0.1:3720 THREADFLO_ENGINEERING_STATE_DIR=/private/tmp/threadflo-shared-sessions-qa-connected node scripts/scoped-session-browser-tests.mjs
node node_modules/typescript/bin/tsc --noEmit --incremental false
NEXT_TELEMETRY_DISABLED=1 npm run build
```

Hosted Actions and Vercel deployments are skipped under the approved spending constraint. The verifiable resource consumption is local build and browser runtime, local test ledger storage and zero model turns. No new paid service, hosted migration, production connection or provider fallback was enabled.
