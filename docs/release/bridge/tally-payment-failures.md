# Tally `get_payments` failures

The hosted audit supplied for this pass: one paired, non-revoked Bridge device with a recent heartbeat from version `0.5.1`; one registered printer marked online; 538 completed sync jobs, 68 failed, two cancelled. All 42 failures in the preceding seven days were operation `get_payments` with error `tally_not_running`. The latest of those failures was 27 November. This session did not query production. The explanation below is from that audit plus the code at `5f509e81`.

## What failed

`pumpAutomation` enqueues a receipt read on a five-minute bucket:

`auto-receipts:${connectionId}:${Math.floor(Date.now() / 300_000)}`

That enqueue did not look at whether Tally could answer. Each new bucket is a new idempotency key, so a down Tally becomes a new `sync_jobs` row. The job retries on the existing backoff (`30s`, `120s`, `600s`, `1800s`) and then lands as `failed`. The next bucket starts another row. Forty-two failures across seven days fits intermittent polling of an unavailable Tally, not a schema crash.

`connect_refused` from the local Tally HTTP client is reported as `tally_not_running`. A successful Bridge heartbeat only means the desktop reached Threadflo. Tally reachability is a separate probe (`connections` on the heartbeat). Printer discovery is a third, independent status. A heartbeat does not prove Tally or the printer.

## What this branch changes

While a Tally connection is `needs_attention` with `tally_not_running`, `tally_no_company`, `tally_company_closed`, `tally_company_mismatch`, or `tally_company_unpinned`, automatic receipt, sale, purchase, and financial enqueue is skipped. Receipt evidence that is already staged is still applied. Printer jobs are not held for Tally.

A heartbeat that reports Tally down, or a refused idempotent read with one of the availability codes, pauses queued idempotent non-push jobs instead of burning attempts. When a later probe is reachable, those paused reads are queued again. Company mismatch and an unpinned company stay in review and are not auto-resumed. Equivalent open idempotent reads (`queued` or `running` only) collapse to one job, so an explicit new verification after a pause can still be created.

A failed or ambiguous financial write is not replayed. Purchase and other non-idempotent writes keep the existing backoff, and `timeout`, `interrupted`, `http_error`, `response_incomplete`, and `response_too_large` stay non-retriable. A later write failure can replace the connection's last error; resume still follows the paused read's own error code.
