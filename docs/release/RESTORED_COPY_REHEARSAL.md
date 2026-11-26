# Restored-copy rehearsal: plan and prerequisites

**Status: approved in principle by the owner (2026-11-26) once (1) fresh production metadata and (2) an approved production backup/restore source are available. Neither is available yet; nothing has been created.** This rehearsal is separate from the empty production-*shaped* stand-in in `evidence/local-rehearsal/`. Results are recorded under `evidence/restored-copy/` and never mixed with stand-in or historical evidence.

## 1. Source

- Production Supabase project `hedaspnaeqwekzdeuukd` (app target confirmed in `evidence/target-confirmation-20261126.json`; schema state to be confirmed by the fresh operator metadata).
- Restore source, in order of preference:
  - **(a)** Supabase "restore to a new project" from a PITR timestamp or daily backup.
  - **(b)** The dashboard's downloadable daily logical backup, restored by the operator.
  Either requires an org member with backup/restore rights. **Missing prerequisite: name that person and the backup/PITR timestamp to use.**

## 2. Isolated destination (decision needed)

| Option | Isolation | Cost | Notes |
|---|---|---|---|
| **A. New private Supabase project** in the same org, created by the restore (recommended) | Separate project ref, keys and network endpoint; only the release operator and restore operator added | **Paid:** compute billed per hour at the chosen size, plus storage for a production-sized copy; the exact figure depends on the org plan (**confirm**). Target life ≤ 72 h | Closest to production (real Auth/PostgREST/Storage, pgvector, platform event triggers). Needs an org owner to approve the new resource |
| B. Reuse disposable project `ddteqtrpqmsmfklgbrov` | Existing nonproduction project, but already used for Vision tests with test users/credentials in local env files | No new project | Would mix real customer data with an environment other people/agents use; first rotate its keys and remove members. Not recommended |
| C. Task-owned local Supabase stack (loopback, this machine) | Loopback only; no remote access | No cloud cost | Requires downloading a production backup to a laptop disk (customer data at rest outside Supabase), which is a data-handling decision for the owner. Platform parity is lower (local images) |

No option is created or downloaded without this decision.

## 3. Access controls and data handling

- Only the named restore operator and release operator have project access. Keys of the copy are used only in the rehearsal environment and rotated or deleted at cleanup.
- Customer data stays inside the copy. Evidence contains only catalog metadata, aggregate preflight counts, runner logs (file names, durations, exit codes), and screenshots/logs of a **synthetic** business created inside the copy (`create_owner_workspace` with fictional names). No real customer, invoice or phone data in logs or screenshots.

## 4. Neutralising integrations on the copy (before anything connects)

1. Run `rehearsal-sanitize.sql` in the copy project. It disconnects accounting/ERP connections and drops their ciphertexts, disables WhatsApp connections and fails pending outbound messages, revokes Bridge devices, clears outbox claims, and revokes pending invitations. Record its counts.
2. Copy project settings: disable Auth email sending (no SMTP; or disable sign-ups and use admin-created, pre-confirmed test users), no custom domain, no webhooks configured at providers.
3. The rehearsal app instance (Vercel preview or local `next` server) gets **only** the copy's URL/keys and **fresh test values** for `BRIDGE_SECRET_ENCRYPTION_KEY`, `BRIDGE_TOKEN_SECRET`, etc. Production ciphertexts therefore can't be decrypted even if a row were missed. No Zoho, WhatsApp, OpenAI or SMTP credentials; Vision flags unset.
4. No production worker (`garment-worker`, `mac-photo-worker`), scheduler (Bridge cloud worker caller, `observability-retention`) or Bridge desktop agent is pointed at the copy.

## 5. Procedure on the copy

1. Pinned queries on the copy, then `build-manifest.ts --ref=<copy ref>`. The package must equal the one built from the fresh production metadata (same 87 files, or explain the difference).
2. `preflight-readonly.sql`: all `*_violations` must be 0. Real counts size `statement_timeout`.
3. Phase 1 (`--phase=security --execute --authorized-ref=<copy ref> --ca-file=<copy root CA>`), then postconditions.
4. Restore point (copy's PITR timestamp or a backup).
5. Phase 2 with an **interruption drill**: terminate the runner's session (dashboard or `pg_terminate_backend`) during a function-replacing file. Expect exit 2 or 3. Resume, reconcile, complete. Record per-file durations.
6. **Restore drill:** restore the copy to the restore point of step 4. Verify with `compare-catalog.ts` that it equals baseline + security, and that history matches.
7. Re-run Phase 2 to completion. Post-checks: pinned queries + analysis (all applied, no drift), `security-posture.sql`, Sales wrapper chain.
8. **Application compatibility on restored data:**
   - New app `e53a9bc`: `real-auth-acceptance.cjs` plus Purchase, Sales→Production O28/O43, Production amendments and Sales finance journeys, all on the synthetic business.
   - Read-only spot checks that existing (restored) records still render (counts and page loads only; no content captured).
   - Old app `8a84da0` against the fully migrated copy: informational only (see `PRODUCTION_ROLLOUT_PLAN.md` §7).

## 6. Retention and cleanup

- Delete the copy project (option A), or drop the restored database/stack and wipe local backup files (option C), within **72 h** of the rehearsal, or immediately on failure investigation completion.
- Revoke copy keys. Remove rehearsal env vars from any preview deployment.
- Keep only the evidence described in §3.

## 7. Remaining prerequisites (blocking)

1. Fresh production metadata (`OPERATOR_INSPECTION_HANDOFF.md`).
2. Backup/restore source and the person who performs the restore.
3. Destination decision (A, B or C) with the cost acknowledged for A.
