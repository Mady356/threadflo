# On-demand collection

The approved mode is an operator-started session. A persistent database and the evidence outbox may exist while no collector process is running. This change does not start a worker and does not turn schedules into merchant collection.

`runAdmitted` inserts one `pilot_sessions` row with `ends_at` set from the enrollment's `session_seconds` (60 to 900) and returns a ticket for that account, dataset and host. It does not call the provider. A second running session for the same enrollment is refused. `pausePilotSession` and `cancelPilotSession` set `cancel_requested`. The existing worker already treats cancellation, rate limits, partial runs, idle exit, and lease recovery as it does for synthetic sessions (`scripts/research/research-worker.mts` and `on-demand-worker-tests.mts`). A later refresh is a new admitted session, not a revived one.

Progress is the existing import run: status, pages, and the session row. Connection failure and authorization failure stay the existing run statuses. Emergency stop cancels running and paused sessions and makes the next decision `emergency_stop`.
