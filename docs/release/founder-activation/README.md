# Founder activation and onboarding

## Working live

An authorized Google Drive read rechecked Brain chapters 00, 06 and 08. Chapter 08 used native tab `t.0` with 405 body elements and 20 multi-run paragraphs. The projected MAP-001 and DEC-010 wording revisions matched the PR #80 read. The connection panel identifies indexed snapshots and records the latest check time. The app uses the existing Docs adapter for an on-demand verified read when given its own authorized read credential.

The installed Codex 0.169.0-alpha.11.1 App Server reported a signed-in ChatGPT account with plan identifier `self_serve_business_prolite`. The guard recognizes this supported workspace identifier separately from the usage-based identifier. Included execution still requires a matching active quota, verified absence of spendable credits, and explicit confirmation that paid overflow and auto-reload are disabled. The corrected probe confirmed a current included window and reported no usable paid credits. Workspace paid overflow and auto-reload remain unconfirmed. No model turn was started. [Codex protocol identifiers](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/auth.rs) · [Business credits and limits](https://help.openai.com/en/articles/20001155-managing-credits-and-spend-controls-in-chatgpt-business)

## Working locally

The founder panel checks identity, private ledger availability, Brain read and write readiness, scoped grant setup, the engineering supervisor heartbeat and source verification. Account inspection runs on request with a same-origin founder check. Map, session and decision actions remain independent of the model.

The existing scoped MCP server supports `read_component`, `read_session` and `read_goal`. Component results include scoped observations, decisions, findings and verification. A session-pinned credential cannot browse outside that session. Linked private goal details require access to their original knowledge session. MCP tools expose no approval, execution, or arbitrary file access.

The installed Codex client opened an ephemeral, read-only App Server session and called the real local MCP `read_component` and `read_goal` tools. It read the exact pinned Production decision from the fixture ledger with zero model turns. Two independently authenticated synthetic founders used the shared ledger on desktop and compact mobile. The Production fixture used the owner-supplied wording “After a successful Production barcode scan, navigate directly to the matching product.” Founder approval, recovery from a failed synchronization, duplicate prevention, stable revisions, supersession, and handoff were exercised in that fixture. Production retained zero execution authority. TF-13 produced a distinct paused goal only after a separate founder confirmed its approved path ceiling and required checks. Its historical verification remains bound to the earlier source in [the prior acceptance](../engineering-v1-local-integration/README.md).

## Blocked activation

| Surface | Required action |
| --- | --- |
| Live Brain write | An authorized editor must approve and add the exact Chapter 08 section below. The founder then approves the exact decision record and separately authorizes that write. |
| Direct app Brain read | Supply a short-lived Docs credential to the existing local adapter. The Drive connector read is already verified. Its credential stays within that connector. |
| ChatGPT | No active Threadflo connector appeared in the available workspace inventory. Review the private workspace connection and eligibility with a workspace admin. |
| Codex execution | Recheck the current usage window when starting work. The owner must confirm paid overflow and auto-reload are disabled before enabling any local supervised run. |

### Chapter 08 change for approval

Target [Brain Chapter 08, tab `t.0`](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit?tab=t.0). Insert one normal-text paragraph with the exact wording `Threadflo Control Room decision records` and a newline into the existing trailing blank normal-text paragraph. Leave that final blank paragraph available for later writes. Review index at time of capture was 195229 UTF-16 units. Re-read and guard against the exact current document revision immediately before any approved edit. Preserve every other paragraph. No change to the native Brain was made for this PR. [Google Docs guarded writes](https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/batchUpdate)

Prepare a local review packet with `node --import tsx scripts/brain-decision-index.ts /private/authorized-brain-capture.json --prepare-section`. The command prints the single guarded insertion and performs no write. It refuses duplicate markers, nonterminal writes and an unsafe existing tail. Keep the packet and the connector capture private. The live Brain check remains independent from authorization to edit.

Follow UPD-01 for the decision itself. This marker introduces a storage section only. Before authorizing a record, review its affected workstreams and keep product approval separate from implementation approval. In the decision card, use **Approve exact revision**, then **Review exact Brain write**. Retry from the same decision if verification is interrupted.

### Prepare the private founder workspace

1. Place the existing approved local configuration in a private `.env.local` or supply it through the local launcher. Use `SATVASEEKR_APP_ENV=development`, a loopback `THREADFLO_ENGINEERING_ORIGIN`, approved nonproduction Supabase Auth settings, explicit operator and founder IDs, and a dedicated private `THREADFLO_ENGINEERING_STATE_DIR` outside the repository. Use the same directory after you restart.
2. Run `npm run founder:workspace -- --check` and `npm run founder:workspace`. Sign in with your own founder account. Open Living Map and expand **Workspace connections**. Stop the preview with Ctrl+C. The launcher binds to loopback and only starts the web preview.
3. For a live Brain read, set `THREADFLO_BRAIN_READ_TOKEN` in the private configuration and use **Check Brain** on a component or session. When a live write is separately authorized, use the editor settings described in [the existing Brain setup](../connected-engineering/README.md#brain-read-and-authorized-write-setup).
4. Create an individual scoped grant for each founder as described in [the scoped client setup](../shared-sessions/README.md#scoped-client-setup). Configure the existing STDIO command `node /absolute/checkout/scripts/scoped-session-mcp.mjs` with private `THREADFLO_ENGINEERING_ORIGIN` and `THREADFLO_SCOPED_CLIENT_TOKEN` environment injection. Keep the token out of shared configuration and shell history.

### Connect an existing ChatGPT workspace

A workspace admin can review the availability of **Add custom MCP server** and an eligible **Secure MCP Tunnel**. Associate an existing approved tunnel with the intended workspace, confirm Tunnels Read + Use, and use the existing private configuration to reach the STDIO command. The tunnel runtime key serves transport only. Give each founder a distinct scope and keep approval on the authenticated founder UI. In ChatGPT, open Plugins, choose **Add custom MCP server**, select **Tunnel**, select the approved tunnel and configure the approved authentication. Verify a scoped component read, request a benign observation, then reload Living Map and verify it appears. Confirm that an out-of-scope read and an approval attempt are rejected. No tunnel provisioning or signed-in ChatGPT action was performed in this pass. [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [Add custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server)

### Check a local Codex connection without inference

With a privately injected scoped token and the local preview running, use `node scripts/codex-scoped-client-check.mjs module:production SESSION_UUID HANDOFF_UUID DECISION_REVISION`. The command starts an ephemeral Codex App Server thread and uses the protocol’s direct MCP read call. It sends no model turns and compares the installed client's returned context to the saved decision. [Codex App Server](https://learn.chatgpt.com/docs/app-server)

For execution, check the exact signed-in workspace seat and included quota in the existing Codex account. A workspace owner should confirm auto-reload is off, paid credits are unavailable to the account, and the workspace spend controls prevent paid overflow. Only after confirming those settings may the operator set `THREADFLO_ENGINEERING_INCLUDED_ONLY=1` for the explicitly launched local supervisor. The worker still checks the live account and quota before every connected model turn. [Business spending controls](https://help.openai.com/en/articles/20001155-managing-credits-and-spend-controls-in-chatgpt-business)

## Verification

Re-run the [Phase 3 test commands](../connected-engineering/README.md#reproduction) against this exact branch with a new private state directory matching the isolated test guard. Run both `connected-engineering-browser-tests.mjs` and `scoped-session-browser-tests.mjs` with the same disposable gateway and scoped test credential. Use the exact Production handoff revision from the browser receipt for the native Codex client check. Compare `brain-decision-index.ts --inspect` to the prior decision hashes. Hosted Actions and Vercel previews remain disabled for this draft. No software purchase, credit purchase, metered inference, hosted mutation or deployment is part of the acceptance.
