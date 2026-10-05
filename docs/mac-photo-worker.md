# Temporary Mac production photo worker

No login agent or automatic startup is installed. This is an explicit foreground
testing worker. Keep the Mac connected to power, online and its lid open.
The launcher prevents idle sleep, but cannot prevent shutdown or lid-close sleep.

## Private settings

Fill only the two blank keys in `.env.worker-production.local` from production
Supabase project `hedaspnaeqwekzdeuukd`: anon/publishable key and server service-role
key. This file must have mode 600 and is Git-ignored. Do not paste keys in chat.
The server key has elevated access; keep it only on a trusted Mac.
Never load this file into the Next.js development server.

## Commands (from the repository directory)

```sh
node --import tsx scripts/mac-photo-worker.ts --check
node --import tsx scripts/mac-photo-worker.ts --once
node --import tsx scripts/mac-photo-worker.ts --run
```

Check is read-only: verifies model files/GPU, credentials and production schema.
Once claims at most one eligible production garment job using the existing queue.
Run keeps processing; Ctrl+C stops new claims and lets the active job finish.
Only one local instance is permitted, and startup rejects a recent hosted heartbeat.
After a one-job run, wait 90 seconds for its last heartbeat to age out before run.
After an abrupt crash, inspect the PID in `.data/mac-photo-worker.lock` and confirm
the old worker has exited before removing that specific stale lock.

The launcher discards inherited staging/test/provider environment values, pins
production and Apple GPU settings, disables optional paid OpenAI analysis and uses
offline verified models. It downloads live source photos locally for analysis and
publishes suggestions, not reviewed values, through existing lease fencing.
It does not post purchases, change stock, or start invoice recovery.

## Verify

Open the live administrator endpoint `/api/internal/product-capture-readiness`.
While running, worker status should become recent. Queue count alone is not success:
inspect the tested product to confirm completed stages and useful suggestions.
No hosted performance or accuracy guarantee is implied by local model readiness.
