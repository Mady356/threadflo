# Threadflo Control Room hosted foundation

## Source and staging evidence

| Source | Revision | Control Room result |
| --- | --- | --- |
| Draft PR #86 and latest HQ work | `b2dbf7cae559d8f8a2c65a16c9cf9e7333ccd142` | Approved V2 UI, Modules, Agents, Technologies, Connections, Improvements, History, scoped sessions, completion criteria, goal and assessment approval, outputs, and pinned handoffs. |
| Draft PR #106 | `214e2bccbf0682172574a05690d3646feb9ad4b6` | Integrates #86 through `9efd0395`. The Control Room pages and engineering and Living Map API, services, and stdio paths compared byte-for-byte with #86. The hosted founder gate still rejects these writes. |
| Permanent staging branch | `9251ff755e3706e0942d522093c8e179ae0d15a5` | Does not contain the integrated HQ UI and APIs. |
| Permanent merchant staging URL | `a74d239b66a70d439c38b544a9d260fc9767c67f` | Last pinned by the release chat. Holds the merchant PWA fix. |
| Latest inspected merchant Preview | `827181fc9e68e3108370aa0cd42c278d3edf49d7` | CLI upload pinned by the release chat's source archive and Preview verification. Has no HQ changes over the smoke-test source. Vercel returned READY without Git SHA metadata for the CLI upload. |
| Merchant smoke-test Preview | `568c5b5cb7600c57352364d7922c2a5afe581d7b` | Protected merchant staging. The comprehensive HQ implementation is absent from its source. |

The synthetic **Threadflo Staging Test** owner created and reopened Purchase `STG-QA-20261211-01` for ₹100. The database receipt showed one confirmed purchase, one line and one unit in Main Store Floor. Production opened an empty Active jobs view as expected for this fixture. Sales showed the newly received synthetic cotton kurta. Accounting showed Not connected. This verifies merchant paths only. [Purchase record](https://threadflo-merchant-staging-bd7ybn8s4-satvaseekr.vercel.app/more/purchases/adbbb453-f4ad-4dd1-9bf9-bb2111062a91)

## Authority and runtime dependencies

| Record | Authority |
| --- | --- |
| Product-wide policy and organization decisions | Threadflo Brain. An indexed section is a verified observation at a point in time. A local approval pending Brain synchronization cannot certify a Brain decision. |
| Sessions, scope, criteria, notes and observations, outputs, exact approval records and assessment revisions | Shared knowledge ledger. A founder approval publishes a structured assessment or HQ item goal. An output describes what a session produced. |
| Handoffs and execution | The handoff stores its immutable context and source revision. Execution requires a separate reviewed plan and permission. The hosted foundation stores and reads paused handoffs. |
| Founder identity | The Auth project verifies the account. The server operator and founder UUID lists authorize HQ, and session membership gates shared records. Merchant profiles and mutable account metadata grant no HQ authority. |
| External client scope | The scoped credential or verified identity establishes the actor and the session ACL establishes record access. In the hosted foundation the private grant table stores only token hashes, an explicit session and component, expiry, and revocation state. |
| Engineering evidence | Repository-pinned registry and recorded evidence. A build SHA grounds the hosted registry. Git ancestry and live merchant observations may be unavailable, and the evidence interface reports those gaps. |

The existing fixture requires a loopback Next server and synthetic Auth issuer, local SQLite, a local fixture authority file, environment grants from a private local file, and stdio Node processes. The dedicated ChatGPT tunnel uses a Mac process and a runtime credential. Its live Brain sibling is separate. The existing execution worker requires Codex, a repository checkout, Git worktrees, sandboxed temporary state, and process status. Existing UI state and discovery handshake state are in memory. They describe interaction and transport state. Reopening a session reads the persisted records.

## Isolated hosted setup

Use an isolated Vercel Preview project with a stable HTTPS preview hostname, Node.js 22 and a **dedicated Supabase project**. The foundation is off unless explicitly configured. The runtime uses verified Supabase Auth cookies, exact founder UUID allowlists, a short-lived connection pool and a limited database login. The hosted route surface serves login and approved HQ paths. Live Brain synchronization, local worker probes, engineering execution commands, and merchant routes are outside that hosted surface.

1. Confirm a dedicated active Supabase project with an available project slot and a Vercel usage budget. Disable public signup and anonymous sign-in. Add both founders via Supabase Auth and verify their email and UUIDs. Use a verified invite or the project's supported password flow. Set the chosen HQ URL and the precise allowed Auth callback on that project.
2. Review and apply [the isolated HQ migration](../../../supabase/hq/001_private_ledger.sql) to the dedicated project. It lives outside the merchant operational migration manifest. Create a separate `threadflo_hq_runtime` database login with a strong password and grant it only `threadflo_hq_writer`. The login can read/update the single ledger and read eligible grant rows. The migration leaves Auth and merchant schemas alone.
3. Configure the isolated Preview with `SATVASEEKR_APP_ENV=staging`, `THREADFLO_HOSTED_HQ=1`, `THREADFLO_HQ_SUPABASE_REF`, the pinned `NEXT_PUBLIC_SUPABASE_URL` and its publishable key, `THREADFLO_ENGINEERING_ORIGIN`, both UUID lists, and `THREADFLO_HQ_DATABASE_URL`. Use TLS with hostname and certificate verification. Add `THREADFLO_HQ_DATABASE_CA` if the provider's endpoint requires its CA. Keep all privileged connection material server-only. Supply the exact Vercel build SHA through the existing Git deployment metadata. Leave Brain, service-role, fixture, cookie-domain and execution worker settings unset. Deploy with the Preview environment.
4. Admit collaborators to a session explicitly. Issue short-lived random scoped credentials server-side. Add the client principal as a session participant, record only the hash and the minimum required write permission, and revoke the grant in the database after the test. Use the read-only grant for Codex handoff retrieval. Use an existing approved connector only after binding its OAuth grant to explicit Threadflo session and component scope.
5. Test the first and second founder on separate devices, a non-founder, session ACLs, a blocked tool call, revoke and retry, and data readback after redeploy with a machine switched off. Capture exact approved revision and handoff IDs. Test backup and restore with disposable data before everyday use.

Postgres serializes writes using a row lock. Each request uses private disposable scratch space to run the maintained SQLite ledger logic against the current snapshot. The commit replaces the durable snapshot atomically. Readers get a consistent snapshot. The existing exact revision and idempotency rules still apply. The whole ledger is transferred for each operation and capped at 8 MiB. This suits a two-founder review and needs real latency and size measurements before long-term use. The cap fails closed. Track size, rewrite and backup cost before broadening use. The SQLite working copy is never an independent authority or a deployment artifact.

### MCP choice

Prefer a direct authenticated HTTPS endpoint. The new stateless endpoint uses the same tool definitions as the local stdio adapter. The scoped bearer route is a foundation for installed clients that can supply an Authorization header. The route lists only tools allowed by the grant, applies session and component access on every tool call, and exposes no approval or execution tools. The existing local adapter also accepts repeated `initialize` requests without resetting its transport state.

ChatGPT's direct connection requires OAuth discovery, issuer and audience validation, consent, and an explicit session grant attached to the authorized account. A bearer restricted to Codex is insufficient for ChatGPT connector configuration. Verify support for resource-bound tokens with the chosen OAuth provider and the workspace's callback before enabling direct ChatGPT. Supabase documents an OAuth server and MCP support. An always-running tunnel keeps its existing client and credential lifecycle, and requires a separately managed always-on host. Do not repurpose the Brain tunnel. [OpenAI MCP authentication](https://developers.openai.com/plugins/build/auth) · [Supabase MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)

A staging evaluation can have zero incremental monthly cost if a free project slot is available and Vercel stays within existing credits. Supabase Free projects can pause after inactivity. An always-available promise therefore requires already-funded capacity or explicit approval for a paid database plan. A suitable dedicated project and zero-incremental-cost capacity were not verified in the connected accounts. [Supabase pricing](https://supabase.com/pricing) · [Vercel Pro](https://vercel.com/docs/plans/pro-plan)

## Verification and open gates

The original real ChatGPT submission and the founder approval are retained in the disposable fixture. The founder browser reopened the exact approved record in a copy. It reused a paused handoff for the same revision. A new installed Codex client session invoked `read_goal` with only the session and handoff IDs. It matched all six values and rejected an out-of-scope read. Model turns and execution approvals were zero. The [sanitized readback receipt](./fixture-handoff-receipt.json) records the comparison.

| Field | Value |
| --- | --- |
| Visual matching fixture session | `a58f8277-4278-4641-a813-33c1a7aa8ffc` |
| Exact decision | `f71c3106-0c8c-419f-84f3-58496346ab74` |
| Founder-approved revision | `884af76cb8d20870c9536766a49fb21d74eed3392b3c38fc4b6fd37e7329c87d` |
| Handoff | `87ed49d2-9c33-454e-b17c-cfda6ccfc8df` |
| Fresh Codex read | `01a26729-0fcc-7bd2-93f4-1a68976087bd` |

The focused suite passed 13 checks with disposable Postgres 17.11. It covers schema isolation, founder sharing, single-winner concurrent approvals, idempotent retries, atomic rollback, older approval and handoff readback after reconnect, revoked credentials, and session and component scope. The ledger revision, size, and digest matched after a database restart. The stdio regression exercised two initialize and discovery cycles on the same process.

| Acceptance check | Local verification | Hosted verification |
| --- | --- | --- |
| 1. Founder opens HQ | Founder browser with fixture Auth | Pending verified founder login |
| 2. Merchant is denied | Non-allowlisted fixture and restricted database role | Pending ordinary merchant identity check |
| 3. Second founder sees shared records | Session sharing in local browser and Postgres | Pending second real founder |
| 4. Create session, note and assessment | Disposable fixture | Pending hosted browser |
| 5. Submit for approval | Disposable fixture | Pending hosted browser |
| 6. Approve | Local founder UI and concurrent Postgres attempts | Pending hosted browser |
| 7. History resolves exact revision | History opened decision `574c9f72-34c6-4d55-a8b8-fc027a6773dc` in its original fixture session | Pending hosted browser |
| 8. Handoff pins original approval | Reused original fixture handoff and confirmed by installed Codex | Pending hosted readback |
| 9. Data survives restart and redeployment | Exact snapshot survived local Postgres restart | Pending hosted redeploy and recovery check |
| 10. Works with the Mac off | Architecture removes always-on laptop dependency from the hosted paths | Pending acceptance on another device |
| 11. ChatGPT and Codex read authorized context | Prior real ChatGPT fixture submission and fresh installed Codex fixture read | Hosted ChatGPT OAuth and end-to-end hosted Codex remain open |
| 12. Session and component isolation | Fixture and database scope and revocation checks passed | Pending hosted negative checks |

A protected URL fetch was rejected by automatic review because the tool would create a temporary share link. The staging conclusion uses read-only deployment metadata and pinned sources instead.

## Approved synthetic hosted pilot

The owner selected the already-running `Threadflo-integration-test` project. On this shared non-production project the HQ code additionally requires `THREADFLO_HQ_INTEGRATION_PILOT=1`, the exact project reference, and the dedicated Preview origin. An HQ account must have a verified reserved-domain email, the server-owned fixture marker, and membership in both founder allowlists. Pilot accounts are independent of the existing Vision and merchant fixture users.

Only the HQ schema and restricted database login are provisioned. The login uses the assigned Supabase pooler and the official CA with certificate and hostname verification. Its effective access was checked on the hosted project before deployment. The limited login can update the HQ ledger. Reads of merchant tables and the Auth schema, and writes to grant records, are denied. Merchant Auth roles have no HQ schema access.

A manual Preview can supply its actual source revision through the server-side `THREADFLO_HQ_SOURCE_SHA` pin. The dedicated hostname stays fixed across deployments. The pilot holds disposable data and has no approval to store real founder records.
