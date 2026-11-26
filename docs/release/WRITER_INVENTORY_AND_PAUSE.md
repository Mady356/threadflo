# Production writer inventory and change-window pause procedure

**Status: proposal. None of these controls has been activated.** Activating them is part of the live-operations authorization in `PRODUCTION_ROLLOUT_PLAN.md` §9.

Source: repository inspection at `main` `e53a9bc`, plus Vercel project metadata (names only). Items marked **confirm** cannot be established from the repository.

## 1. Who can write to the production database

| # | Writer | Path to the database | Stopped by the proposed Vercel Firewall rule? | Pause action |
|---|---|---|---|---|
| W1 | Signed-in users through the app (180 of 257 API routes accept POST/PUT/PATCH/DELETE; some GET routes call RPCs and cannot all be proven read-only) | Browser → `app.threadflo.in/api/*` (Vercel functions, service role) → PostgREST/RPC | Yes, **if the rule denies all `/api/*` methods**, not just non-GET | Firewall rule: deny `/api/*` (all methods) with 503 |
| W2 | Supabase Auth (sign-up, password sign-in, OTP verify, password reset, `updateUser`, **automatic token refresh from any open tab**) | Browser → `hedaspnaeqwekzdeuukd.supabase.co/auth/v1` directly | **No** | Cannot be fully paused. Optionally disable new sign-ups in Auth settings for the window. Sessions and refresh tokens keep being written (see §3) |
| W3 | Storage uploads with signed upload URLs issued **before** the window (Sales references, order attachments, capture evidence; Supabase signed upload URLs last 2 h) | Browser → Supabase Storage directly | **No** | New URLs stop when W1 stops. Already-issued URLs stay usable up to their expiry. Start the forward phase ≥ 2 h after the firewall rule, or accept orphan objects (their database rows need an API finalize call, which is blocked) |
| W4 | `garment-worker`, `mac-photo-worker` (`.env.worker-production.local`: service role, `THREADFLO_WORKER_KIND`) | Worker host → Supabase PostgREST/RPC directly | **No** | Stop the worker process(es) on their host(s). **Confirm** the host inventory and that nothing auto-restarts them |
| W5 | Bridge cloud worker (`GET /api/bridge/cloud/worker`, bearer `CRON_SECRET`/`BRIDGE_CLOUD_WORKER_SECRET`, maxDuration 300 s) | Scheduler → Vercel → database | Yes (all-methods rule) | **Confirm** the caller (none defined in the repo or `vercel.json`; likely a Vercel dashboard cron or external scheduler). Pause it at the source too, so failures don't trigger alerts |
| W6 | Bridge desktop agents in shops (poll, heartbeat, print/sync jobs, receipts) | Agent → `/api/bridge/agent/*` | Yes | Agents queue locally and retry with backoff (`bridge-agent/src-tauri/src/worker.rs`). Jobs stay queued until the rule is removed |
| W7 | Zoho Books webhooks (`/api/webhooks/zoho`), WhatsApp webhooks (`/api/communications/webhooks/whatsapp`), Zoho OAuth callback | Provider → Vercel | Yes | 503 responses. Redelivery depends on each provider's retry policy (**confirm** for both). Events not redelivered must be reconciled after the window (Zoho: re-read changed records; WhatsApp: delivery statuses only) |
| W8 | Telemetry prune (`observability-retention` workflow, 02:17 UTC daily → app API with `OPS_PRUNE_TOKEN`) | GitHub Actions → Vercel | Yes | Keep the window away from 02:17 UTC, or disable the workflow for the day |
| W9 | People with dashboard/SQL editor or direct connection access | Direct | No | Change-window freeze for all operators except the release operator |
| W10 | Supabase platform-internal writes (Auth housekeeping, Storage metadata, statistics) | Internal | No | Not controllable. Don't affect application tables |

Not present (checked): `pg_cron` jobs, `pg_net` outbound HTTP, Supabase Edge Functions, Vercel cron entries in `vercel.json`, client-side direct table writes (no browser code calls `.from().insert/update/delete` or `.rpc()`).

## 2. Procedure

1. **T−1 day:** confirm W4/W5/W7 items above. Announce the window to shops (Bridge queues locally). Have the 503 response text ready.
2. **T−2 h (if W3 must be fully excluded):** enable the Firewall rule denying `/api/*` (all methods). This blocks W1, W5, W6, W7 and W8, and stops new signed upload URLs.
3. **T−5 min:** stop W4 workers; pause the W5 scheduler; operator freeze (W9); optionally disable new Auth sign-ups (W2).
4. **Drain check (read-only):**
   - `pg_stat_activity` shows no `active` or `idle in transaction` application sessions (service-role/authenticator) except the release operator.
   - Two samples of `sum(n_tup_ins+n_tup_upd+n_tup_del)` over application schemas, at least 60 s apart, are equal.
   - This is **evidence** of quiescence, not a guarantee: W2 and W10 continue by design.
5. **In-flight transactions:** requests running when the rule takes effect complete or fail normally (Vercel functions ≤ 300 s; each RPC is one transaction). The drain check waits for them. Nothing is killed except by explicit operator decision (`pg_cancel_backend` on an identified application session).
6. **Restore point:** record the PITR timestamp after the drain check, then run Phase 2 (`PRODUCTION_ROLLOUT_PLAN.md`).
7. **Resume (success):** deploy, smoke test, remove the Firewall rule, restart W4, unpause W5, re-enable sign-ups, then reconcile W7 events that weren't redelivered.
8. **Resume (abort to restore point):** see §3. Then remove the rule with the old app still deployed.

## 3. What a restore to the restore point does and does not lose

A Supabase PITR restore returns the **whole database** to the timestamp, including `auth` and `storage` metadata. The Storage object files themselves are not rolled back.
- **Not lost:** application writes blocked by the pause (W1, W4–W9) never happened, so nothing of theirs exists after the timestamp.
- **Lost or reverted:**
  - **W2 Auth:** sign-ups, password changes and refreshed sessions after the timestamp are reverted; affected users sign in again or repeat their change.
  - **W3 Storage:** objects uploaded through still-valid URLs remain as files without metadata rows, so they're orphaned and harmless.
  - **W10 platform writes:** reverted.
  - **Missed callbacks:** any W7 callback a provider doesn't redeliver.
- **Unknown until verified:** any writer not in this inventory. The drain check shows only that no application table changed during the sample interval.

So the claim is: **with the pause in place, restoring to the restore point loses no application-table writes from paused writers**. It does revert Auth/session changes and leaves orphan Storage objects from the categories above.
