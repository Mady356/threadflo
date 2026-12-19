# Isolated first-trial setup

See [On-demand pilot collection](on-demand-collector.md) for the bounded collector and revised costs.

The owner must approve the region, budget, immutable release, named researcher, exact disposable account, datasets, dates, access window and deletion schedule. Start with a distinct sandbox and closed provider egress. The prior list-price estimate remains the planning reference. [Environment proposal](isolated-research-environment.md)

## Local fixture setup

Use Node 22, PostgreSQL 17 on PATH and the repository lockfile. Install the locked dependencies before working offline. Run from the research candidate checkout.

```bash
npm ci
bash scripts/research/first-trial-environment.sh check-tools
bash scripts/research/first-trial-environment.sh fixtures
# Or run the complete local acceptance pipeline:
bash scripts/research/first-trial-environment.sh acceptance
```

The fixture command starts disposable loopback PostgreSQL, the ordinary Explorer and a separate collector. Sign in through the displayed development instructions. Stop the launcher after testing. Use only the seeded identities and sample data. Real HTTPS transport requires a production process and remains closed in this setup.

## Hosted roles and configuration

| Runtime | Credentials and settings | Network |
| --- | --- | --- |
| Explorer | `RESEARCH_WEB_DATABASE_URL` with `research_app` only, broker origin, public X25519 envelope key, exact OAuth callback and regional public client ID. | Research DB and private broker ingress. No provider API egress. |
| Identity broker | `RESEARCH_IDENTITY_DATABASE_URL` with `research_identity_broker` only. Public issuer and project verification settings for the approved Supabase identity project. | Research DB and exact identity project. Private TLS ingress from Explorer. |
| Collector | Unique release-scoped login with `research_worker` only, `RESEARCH_WORKER_DATABASE_URL`, X25519 private envelope keys, refresh fingerprint HMAC key, regional OAuth client secret if applicable, and the exact approved origin. | Research DB, exact provider API and token origins or exact Bridge HTTPS origin. DNS and TLS validation. Deny redirects and all other destinations. |
| Bridge trial server | Function-only `RESEARCH_BRIDGE_VERIFIER_DATABASE_URL`, separate `BRIDGE_TALLY_RESEARCH_DATABASE_URL` with `bridge_research_runtime` only, scoped device token signing and Bridge configuration. | Research verifier DB and isolated operational trial DB. Authenticated native device ingress. |
| Bridge pruner | Login with `bridge_research_cleanup` only and `BRIDGE_TALLY_RESEARCH_CLEANUP_DATABASE_URL`. | Isolated operational trial DB. Independently scheduled once per minute. |
| Owners | Research and operational trial owners are administrative identities. No owner or verifier secret in Explorer, worker, CI, image or source. | Private administration and the approved secret vault. |

All databases use verified TLS, exact hosts and separate users. The researched tenant and operational test business require an explicit mapping. The isolated operational sandbox can host the ordinary Bridge routes without giving the research queue roles write access to operational tables. Set `NODE_ENV=production` for a reviewed hosted build, `RESEARCH_LIVE_MODE=disabled` initially, and omit fixture and development identity settings. Configure `RESEARCH_IDENTITY_BROKER_ORIGIN` and `RESEARCH_OAUTH_CALLBACK_URL` on the Explorer. Launch the broker with `node --import tsx scripts/research/identity-broker.mts` and start a collector session with `npm run research:worker -- --session --max-seconds=900 --idle-seconds=15` under separate service users. Launch the pruner with `node --import tsx scripts/research/tally-bridge-cleanup.mts`. The pruner heartbeat must remain under three minutes with the worker and Windows device stopped.

### Immutable release and database setup

1. Build the reviewed source in trusted release CI. Record the source commit, signed build provenance, immutable deployed image digest for each workload, environment ID and reviewer. Use one reviewed release digest for both workloads, or record the digest of a signed manifest that pins both workload images. Verify the running image digest and isolated network configuration from the deployment control plane. Keep deployment and secret-injection permissions away from the application service identities. An instance identity, a tag or an application-supplied commit SHA alone does not establish the running artifact.
2. The trusted deployer issues a different short-lived PostgreSQL login to the collector and Bridge verifier for each reviewed release. Use a protected deployment mechanism that injects the credential only into the verified workload, ideally an authenticated workload credential protected from copying and reuse. The database evaluates the actual session login against an owner-recorded deployment. A stolen database credential could impersonate the workload until revoked. A platform unable to establish and protect the workload binding keeps this gate closed.
3. As an owner in the dedicated *research* database, run `npm run research:admin -- migrate`. Confirm the role matrix and verify no business relations are present. As an owner in the disposable *operational* database, apply the independently reviewed chain with `20261127200000_bridge_tally_research_reads.sql` exactly once. Inspect the runtime and cleanup execute grants and run the cleanup heartbeat. Rehearse on a fresh trial DB if the competing #47 migration was ever applied on a disposable target. Keep all services closed to providers throughout migration and restore validation.
4. Provision group memberships with deployment-specific names through the approved owner database client. Issue login credentials from the vault. The collector receives `research_worker`, the verifier receives `research_bridge_verifier`, and each Bridge operational login receives exactly its designated group. Confirm the verifier cannot read authority tables, assume the collector role or read/write operational account tables. Remove access to the initial accounts before switching on live mode.
5. Record the signed attestation reference, environment, image digest and protected login names in `research.trial_deployments`. Set both the deployment and approval expiry to the authorized pilot window or earlier. Insert nothing for a hosted release until the trusted control-plane check exists. Hosted attestation is currently open.

Example owner SQL uses psql parameters supplied out of band. The collectors and the broker cannot run these inserts. Log the authorization and the reviewer ID in the restricted approval record.

```sql
insert into research.trial_deployments
  (environment_id, build_digest, worker_login, verifier_login, attestation_reference, attested_at, expires_at)
values (:'env_id', :'image_digest', :'worker_login', nullif(:'verifier_login','')::name,
        :'attestation_ref', :'attested_at'::timestamptz, :'expires_at'::timestamptz)
returning id;

insert into research.live_provider_approvals
  (tenant_id,provider,approval_reference,adapter_version,expires_at)
values (:'tenant_id'::uuid,:'provider',:'approval_ref',:'adapter_version',:'expires_at'::timestamptz);
```

Record the tenant consent reference, timestamp, consent expiry and `retention_until` in UTC. Use the owner admin CLI to create the verified identity mapping and grant `read,manage,import` for the trial window. Keep `sensitive`, `export` and `delete` separate. Use `npm run research:admin -- live-authorize "<approved-reference>"` only after scope verification. This records a reference. It does not grant provider access without an active, matching account-specific approval and deployment.

## First provider

### Zoho Books, single regional test organization

1. Register a distinct sandbox OAuth client. Use only a disposable organization with no other organization grants and a seeded invoice. Confirm both the accounts and API origins for its exact region. Apply the hosted log canary first. The initial pilot admits only the invoice list with an explicit date range. Documents, individual invoice detail and unrelated modules remain outside this approval.
2. Record an owner approval with the exact numeric organization ID, regional API and accounts origins, dataset `{invoices}`, start/end days, narrow enrollment deadline and expiry. Initially leave `research_connection_id` null. Use the same deployment/environment/build tuple and adapter version as the verified release. Select the authorized regional provider in `RESEARCH_LIVE_PROVIDERS`.
3. Run new OAuth enrollment through Explorer. This asks for `ZohoBooks.settings.READ`. The worker admits the approved token exchange and organization identity call only. The owner independently confirms the returned organization against the sandbox, then sets `research_connection_id` on the existing approval. The database checks that this exact connection matches the identity-only grant. Reauthorize the exact connection while the enrollment window is open. This asks for settings and invoice read scopes, then verifies the same authenticated account again. No collection before that confirmation.
4. Collect an explicit one-day invoice range. Compare the IDs and dates to the disposable Zoho organization and inspect restricted views. Stop if the provider omits scope evidence, reports another API origin, ignores the date window or returns another organization. Test a wrong account and expired window. Exercise two authorized collectors against access expiry and record that only one refresh reservation wins. At shutdown revoke the OAuth grant in the provider console and disconnect locally. The live trial worker uses a manual provider-side revoke procedure so withdrawal does not require making a new provider call.

### Windows Bridge with a disposable Tally company

1. Use an approved Windows x64 VM, checked build and internal installer, licensed TallyPrime and disposable books with a fixed company GUID and known limited history. Follow the Windows installation and device checks in the transport runbook. [Device trial](../tally-zoho/12-authorized-trial-runbooks.md)
2. Independently confirm the sandbox business, ERP connection, paired device, company GUID and as-of date. With live disabled, use the owner enrollment script to create the exact research connection. Set the public sealing key. Use a newly generated test-only 32-byte base64url bearer provided by a protected vault pipe, never a shell argument or browser field.

   ```bash
   approved_vault_command | env RESEARCH_LIVE_MODE=disabled RESEARCH_TRIAL_OWNER_SETUP=approved-isolated-test \
     node --import tsx scripts/research/first-trial-tally-enroll.mts \
     "$tenant_id" "$researcher_id" "$research_connection_id" "$erp_connection_id" "$device_id" "$company_guid" "$as_of"
   ```

3. The research owner records `research.trial_provider_approvals` with the exact Tally connection, company, ERP connection, device, fixed date, approved Bridge HTTPS origin and datasets. The operational sandbox owner inserts a queue grant with the matching test target and the SHA-256 of the bearer. Include parent datasets explicitly if approving bills or batches. Tally's full scan covers eligible history through the fixed day. Use only the tiny approved books.
4. Check the verifier grant, cleanup heartbeat and correct device, then separately authorize the live switches and egress for this trial. Run Health, scoped read-only collection, restart, lease and revoke checks. Compare before/after snapshots of Tally stock/Day Book and the sandbox operational data. Do not enable accounting, stock or printing automation for this exercise.

## Hosted OAuth log canary

Use the approved isolated ingress and a synthetic stub configured by the deployment operator before using any real provider. Submit unique test values of at least 16 characters for callback code, state, bearer and error description. Observe a success redirect with no credential-bearing query fields and one rejected callback. Exercise proxy and app error paths. Export the complete event window for the CDN, load balancer, reverse proxy, web, broker, collector, error tracking and audit sinks. Verify each export covers both attempts. Run the checker against all exports without printing the marker values.

```bash
node scripts/research/oauth-log-canary.mjs "$restricted_marker_file" \
  "$edge_log" "$proxy_log" "$web_log" "$broker_log" "$collector_log" "$error_log" "$audit_log"
```

Reject a leak, an empty export or missing source evidence. Configure structured redaction before allowing real redirects. Retest sanitized failure handling and record the sink and retention policy. Hosted canary evidence is pending.

## Recovery, retention and rollback

- Take daily encrypted backups with seven-day retention or the shorter approved schedule. Store keys separately and verify restore to a blank isolated target. Restore with provider and Bridge egress disabled, logins disabled, original app settings removed and expired tenant evidence withdrawn or purged. Verify an authorized restore and an unauthorized read. Confirm `research.apply_retention()` and the independent Bridge pruner; reconcile evidence residuals in backups with the merchant consent schedule.
- Emergency stop removes provider egress, revokes the deployment and provider-approval rows, removes the global live reference through `research:admin -- live-withdraw`, revokes the research grant and disables the Bridge switch. Revoke the exact operational queue grant, quarantine the enrolled device or unpair it, then revoke the provider credential out of band. Verify an already queued operation, proof, dispatch, result and retrieval are refused. A request already transmitted to an external system cannot be recalled.
- Export only approved audit and aggregate evidence before a rollback. Revert to the last approved build with all live paths disabled. The research schema change is additive. Prefer disabling the rollout and retaining the schema until the restore/delete decision is recorded. If removal is eventually approved, restore the verified pre-migration backup or review explicit removal of the two install triggers, scope trigger, functions, authority tables, epoch column and role memberships. Do not use a broad cascading drop on the research schema. For operational rollback use the scoped transport rollback and validate the original device/ERP relationships and write privileges. [Transport rollback](../tally-zoho/11-bridge-transport-review.md)

For an empty or already evacuated isolated operational database, the following rollback was rehearsed against the full disposable migration chain. Stop the verifier, queue and pruner first. Revoke and disconnect the isolated logins and reconcile any protected backup. The group roles are cluster-wide. Drop them only after verifying there are no other owning databases or services. Preserve the migration audit history.

```sql
begin;
drop policy bridge_research_read_device on public.bridge_devices;
drop policy bridge_research_read_connection on public.erp_connections;
revoke select (id,business_id,token_version,revoked_at) on public.bridge_devices from bridge_research_owner;
revoke select (id,business_id,device_id,provider,connection_mode,status,disconnected_at,config)
  on public.erp_connections from bridge_research_owner;
revoke usage on schema public from bridge_research_owner;
drop schema bridge_research cascade;
drop role bridge_research_runtime, bridge_research_cleanup, bridge_research_owner;
commit;
```

Verify that the scoped policies, queue and roles are gone and that the existing business, device, ERP, printing and accounting records remain accessible through their ordinary roles.
