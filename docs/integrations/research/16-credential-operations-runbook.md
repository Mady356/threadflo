# 16 Credential operations runbook: migration, keys, rotation, recovery

Applies only to a dedicated research database. Nothing here touches Supabase or the production deployment. **No hosted migration has been applied by this branch.**

## Process layout

| Process | Database URL variable | Login | Key material | Must NOT have |
|---|---|---|---|---|
| Web (Next.js routes `/api/internal/research`) | `RESEARCH_WEB_DATABASE_URL` | `research_web` | `RESEARCH_CREDENTIAL_PUBLIC_KEY` | `RESEARCH_DATABASE_URL`, `RESEARCH_WORKER_DATABASE_URL`, `RESEARCH_CREDENTIAL_PRIVATE_KEYS`, `RESEARCH_CREDENTIAL_KEY`, `RESEARCH_FIXTURE_TESTING` (it refuses to serve) |
| Worker (`npm run research:worker`) | `RESEARCH_WORKER_DATABASE_URL` | `research_collector` | `RESEARCH_CREDENTIAL_PRIVATE_KEYS` (current first) | owner URL; `RESEARCH_FIXTURE_TESTING` (it refuses to start) |
| Admin (`npm run research:admin`) | `RESEARCH_DATABASE_URL` | schema owner | private keys only for `rekey` | — run from an operator host, never the web host |

## Migrating a revision-2 store to revision 3

1. Back up the research database.
2. Generate the sealing key pair on the **worker host**:
   ```bash
   npm run research:admin -- keygen /secure/path/research-sealing.key
   ```
   It prints `key id …` and `RESEARCH_CREDENTIAL_PUBLIC_KEY=…`, and writes the private key 0600. It refuses to overwrite an existing file. Move the private key into the worker's secret store and keep an offline, access-controlled backup (see Recovery).
3. Apply the migration as the owner:
   ```bash
   RESEARCH_DATABASE_URL=postgresql://<owner>@<host>/<db> npm run research:admin -- migrate
   ```
   Migration 003 creates `research_web` and `research_collector` **without passwords**, re-grants privileges, creates `connection_ops` and the lease-bound functions, and **destroys every legacy `v1:` envelope** (those connections become `authorization_required` and must be re-authorized; unconsumed v1 OAuth states are deleted).
4. Set login passwords out of band, from an interactive `psql` as the owner (`\password research_web`, `\password research_collector`). Never put a password in a migration, shell history or log.
5. Verify isolation from the operator host:
   ```bash
   npm run research:admin -- check-isolation "<web url>" "<worker url>"
   ```
   Expect `web login: isolated` and `worker login: isolated`.
6. Configure the processes per the table above, remove `RESEARCH_CREDENTIAL_KEY` everywhere, start the worker, then the web tier.
7. Re-authorize the connections flagged by step 3.

Rollback: the revision-2 code cannot read `rs2` envelopes and relies on privileges migration 003 removes. Roll back by restoring the step-1 backup, not by reverting the migration in place.

## Key rotation

1. `keygen` a new key on the worker host.
2. Set the worker's `RESEARCH_CREDENTIAL_PRIVATE_KEYS=<new>,<old>` and restart it. It logs `sealing key <new id> (1 retained for rotation)`.
3. Set the web tier's `RESEARCH_CREDENTIAL_PUBLIC_KEY=<new public key>` and redeploy. The worker refuses to start if a configured public key does not match its current key.
4. Re-seal stored credentials (worker host, owner URL, same private key list):
   ```bash
   npm run research:admin -- rekey
   ```
   Output is counts and key ids only, e.g. `{ keyId, rekeyed, alreadyCurrent, unreadable }`, also written to the audit log as `credentials_rekeyed`. Each row is replaced only if unchanged since it was read. Run again until `rekeyed` is 0; `unreadable` must be 0.
5. Keep the old key for at least 30 days (the maximum life of a queued revocation; interactive operations expire after 15 minutes and OAuth states after 10), then remove it from the list, restart the worker and destroy every copy.

Compromise of a private key: rotate immediately (steps 1–4), then remove the old key without waiting, and treat every credential that was sealed under it as exposed: revoke at each provider and re-authorize.

## Recovery

| Situation | Action |
|---|---|
| Worker private key lost, no backup | Stored credentials are unrecoverable by design. Generate a new pair, deploy it, and re-authorize every connection. Data already collected is unaffected. |
| Worker host lost, key backed up | Restore the key from the offline backup to the new host's secret store; verify with `check-isolation`. |
| Web reports `credential_isolation` (503) | The web process has worker or owner material, or its login has worker privileges. Fix the environment or role; never "fix" it by granting the web login more. |
| Operation stuck `queued` | The worker is not running or cannot reach the database. Operations expire (15 min) and are failed without running; the researcher retries. |
| Worker crashed mid-operation | Nothing to do: the lease expires and the next worker re-runs it (B13). |
| `credentials_destroyed` audit row with `revoke: failed` | Provider-side revocation was not confirmed after 5 attempts. Revoke manually in the provider's console. |
| A connection must be revived after disconnect | Only a new authorization (connect/OAuth) can do it, and only after revocation finished. Direct status edits are refused by trigger, including for the owner. |

## Logging rules

- Workers log operation ids, kinds, outcomes and key ids. Never credentials, envelopes, keys, codes or provider bodies.
- Route errors return the worker's own message only; unexpected errors are logged by class name.
- The live environment must drop query strings from request logs for `/api/internal/research?op=oauth_callback` (the authorization code is in the URL; see [15, risk 3](15-credential-isolation.md#remaining-risks-not-closed-by-this-work)).


For the foundation hardening upgrade, see [18 Shared contract and migration notes](18-shared-contract-changes.md) and [22 OAuth/security review](22-oauth-security-hardening.md). Apply research migrations 005 and 006 only to the isolated research store; pending account selections now participate in worker key rotation.
