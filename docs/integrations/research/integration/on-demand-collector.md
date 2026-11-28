# On-demand pilot collection

INT-RESEARCH-08 covers demonstrations for two to three companies. The isolated research database and its queue persist across sessions. The web process and independent identity broker serve evidence and authorize requests. An operator starts the separate collector only when pending connection or collection work needs it.

## Start a local fixture demonstration

Use Node 22, PostgreSQL 17 on PATH and the repository lockfile. Run both terminals from the same checkout with the same fixture directory and PostgreSQL port. An omitted directory uses `.research-dev` for both terminals.

**Terminal 1**

```bash
npm ci
npm run research:dev -- --web-only
```

Open `http://localhost:3190/internal/research` and sign in with the displayed fixture instructions. Choose an authorized synthetic business and queue the work. Explorer shows **Collector unavailable** while evidence already in the database remains browsable.

**Terminal 2**

```bash
npm run research:dev -- --collector-only --max-seconds=900 --idle-seconds=15
```

On macOS with Homebrew PostgreSQL 17, prepend `/opt/homebrew/opt/postgresql@17/bin` to `PATH` in each terminal if needed. Leave Terminal 1 running between sessions. Closing the fixture web launcher also stops its PostgreSQL service. Relaunch it with the same fixture directory to see the saved evidence. Keep fixtures and their local trust-based PostgreSQL separate from real data.

## Run and monitor an approved isolated session

An isolated hosted target still requires separate approvals and deployment attestation. With the dedicated worker login, private sealing keys and other existing approved worker settings loaded through the runtime's protected secret configuration, run from the reviewed checkout or immutable image.

```bash
npm run research:worker -- --session --max-seconds=900 --idle-seconds=15
```

- `--once` still drains one pass of currently claimable operations and runs. A Tally request that parks after submission can be queued again after this pass exits.
- `--session` adds repeated claim cycles and waits through short source polling and retries. The example stops admitting work after 15 minutes or exits after 15 seconds without progress. Asynchronous source waits release their database lease. Future work keeps its PostgreSQL eligibility timestamp, attempt history and checkpoint. A retry due beyond the session can be run at its displayed eligible time.
- Explorer distinguishes collector availability from the business's work states. It shows queued, collecting, waiting for source, waiting for retry and completed. Connection operations have a separate status table. On expected backoffs, the browser displays the next eligible time. CLI output records operation/run IDs and the next durable wake known at exit.
- Stop with **Ctrl+C**, or send **SIGTERM** to the collector process in its supervisor. Already admitted connection operations may settle. An import stopped between pages releases its current lease while keeping its last committed checkpoint. A 45-second shutdown grace bounds an unresponsive shutdown. A forced stop leaves the existing run or operation lease to expire and all durable fences in force.
- Restart with the same command and store. Graceful pause and scheduled retry need no manual requeue. After a hard stop the normal import lease is 60 seconds and the operation lease is 120 seconds. Wait for the relevant lease/eligibility time, or use a longer idle window such as `--idle-seconds=125`. A run explicitly marked **Interrupted** retains the existing **Resume** action. A timed-out or ambiguous OAuth/refresh operation must follow the existing credential reconciliation procedure.
- Use `RESEARCH_ISOLATED_WEB=1` together with `RESEARCH_EXPLORER_ENABLED=1` on the dedicated research-only web runtime. This uses the same sign-in and Explorer while omitting the operational shell, workspace bootstrap and item-naming requests. The fixture launcher sets it for both login and Explorer. The web tier receives its existing app-role URL, public sealing key and broker reference. [First-trial roles and controls](first-trial-environment.md)

## Maintenance and emergency stop

Apply the application research-store migrations through the owner procedure before starting the verified runtime. Keep the standard release, identity, consent, exact-account and network controls. The fixture proof and local cost assessment do not authorize hosting or provider access.

- Run daily research retention with the independent `research_retention` group and a dedicated login. Supply its URL as `RESEARCH_RETENTION_DATABASE_URL` only to the maintenance job. The login can execute the isolated expiry purge. Use the existing approved scheduler or run it manually for a local demo. Monitor the scheduler and test restoration against an isolated copy. Database read authorization hides expired evidence between maintenance runs.
- Tally raw-result cleanup remains a separate minute-by-minute job on its scoped operational login whenever a trial grant or temporary result remains. A missing heartbeat continues to block the Bridge queue. The collector start or shutdown path does not run this pruner.
- If approval is withdrawn, revoke the deployment or provider approval, revoke the researcher grant or tenant consent as applicable, and disable provider egress. The owner can remove the global reference with `npm run research:admin -- live-withdraw`. For Tally also revoke the operational queue grant and quarantine or unpair the approved test device. Complete external OAuth revocation through the provider's approved console. These steps do not require the collector. Existing lease/epoch and approval checks apply when it restarts. [Revocation and recovery procedures](first-trial-environment.md#recovery-retention-and-rollback)

```bash
npm run research:retention
node --import tsx scripts/research/tally-bridge-cleanup.mts
```

## Infrastructure and incremental costs

Reuse the verified constraints in [Threadflo Brain Decisions](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit). The existing Supabase primary and integration-test databases contain operational relations and are unsuitable as the research evidence store. Existing paid web/compute headroom, isolated database capacity and Azure credits remain unverified. The existing Windows VM, if available and approved, would serve as the Tally test device. A collector with provider credentials still needs an approved and isolated runtime.

| Option | Estimated monthly increment | Conditions |
| --- | --- | --- |
| Existing local machine | $0 additional cloud spend | Synthetic demos on loopback. Machine time, backups and electricity stay local. |
| Existing approved isolated runtime | Potentially $0 additional collector compute | Confirm available capacity and billing allowance. Keep the persistent research database and separate identity broker. |
| One-off Linux/x86 Fargate task | About $0.10 for 4 billed hours at 0.5 vCPU and 1 GB. About $0.39 at 2 vCPU and 4 GB. | Illustrative eight 30-minute sessions at US East (N. Virginia) public rates. Actual runtime includes image pulls, with a one-minute minimum. Region, sizing and private connectivity require review. |
| Previous dedicated always-on proposal | About $61 base plus backups and other services | $12 web VM, $24 collector/broker VM, $25 standalone Supabase Pro with one Micro. A normal stopped Lightsail instance continues to accrue charges until deletion. |

With the previous $12 web and $25 store and an approved existing broker host, the public-price example is about **$37.10/month** including one-off collector compute, compared with $61 before backups. If the broker needs its own $12 instance, the corresponding example is about **$49.10/month**. These estimates exclude registry, network/NAT/private connectivity, secret storage, backups, logs, tax and Bridge hosting. A dedicated additional Micro in an existing paid Supabase organization can have a different marginal price depending on the included compute credit. Actual subscriptions and credits were not verified for this change.

[Amazon ECS/Fargate billing](https://aws.amazon.com/ecs/pricing/) · [AWS US East compute rates](https://docs.aws.amazon.com/solutions/latest/prebid-server-deployment-on-aws/cost1.html) · [Lightsail fees when stopped](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-frequently-asked-questions-faq-billing-and-account-management.html) · [Supabase plan and compute credits](https://supabase.com/pricing) · [Previous environment proposal](isolated-research-environment.md)

## Local acceptance

The full acceptance command, `npm run test:research:ci`, passed **30 of 30** suites at `705e0cc9908e17bd115068da4fe3089f4cffcad0`. It covered all seven fixture provider families, eight Zoho regions, shared security, Tally transport, TypeScript, lint and operational regressions. The seven targeted on-demand checks covered async Tally reads, stopped-worker browsing, separated tenants, graceful and interrupted recovery, deferred retries, restart after revocation, idle and budget exit, and expiry with an independent retention login. The browser used the web-only launcher, stopped and restarted a bounded collector, and completed a collection queued through Explorer while stopped. It recorded zero operational bootstrap or item-naming requests, browser errors, failed HTTP responses and external requests. The Tally cleanup regression also passed with the collector and device stopped. Scope is local synthetic acceptance. Hosted and real-provider readiness remains under the prior approval gates. [Exact suite evidence](../evidence/on-demand-collector-results.json)
