# Karigar balances agent (first version)

Status: **design and offline implementation only.** Karigar pay has no enabled capability in `lib/intelligence/capabilities.ts`, and this change does not add one. No route, worker or deployment. Test evidence below is from synthetic fixtures.

## Purpose

Answers "How much do I owe each karigar?" from Threadflo production jobs, receipts, payments and advances.

## Engine

`lib/intelligence/karigar/balances.ts` exports `karigarBalances(input)`. It is a pure function with no I/O, clock or model call. Shared helpers are in `lib/intelligence/balance-records.ts`.

### Input (snapshot shape)

See `fixtures/agents/karigar-balances/snapshot.json`.

| Field                   | Meaning                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `source`, `collections` | Source ID and collection names, used only to build evidence IDs.                                        |
| `workers[]`             | `id` and `name` only. Phone numbers are not part of the type; the evaluation adapter never passes them. |
| `jobs[]`                | `id`, `worker`, `quantity`, `rate` (paise per piece), `status`.                                         |
| `receipts[]`            | `id`, `job`, `quantity` (pieces received), `at`. Raw rows, repeats included.                            |
| `payments[]`            | `id`, `worker`, `amount` (paise), `at`, `kind`. `null` when the collection is unavailable.              |
| `advances[]`            | Same shape. `null` when advances are not recorded.                                                      |

### Rules

- balance = Σ(pieces received × job rate) − payments − advances.
- A receipt (or job, payment, advance) synced twice with identical content counts once and is mentioned in the text.
- The same ID with different content is a contradiction. Every balance is withheld (`status: "withheld"`, `source_conflict:<source>`), because any one karigar's figure could be wrong. A receipt for an unknown job, a fractional or negative quantity, a negative or unreadable amount, or a received job without a karigar is handled the same way.
- A negative balance means the karigar holds an advance not yet adjusted against work. The item carries `holdsUnadjustedAdvance: true` and the text says so.
- A received job without a usable rate makes that karigar's balance unknown (`null`), never zero; other karigars are still answered, with a gap caveat.
- Advances not recorded: balances are given, marked as excluding advances, with `source_missing:<source>`. Payments not available: withheld, because unpaid and unknown are different.
- More pieces received than the job asked for is flagged `received_exceeds_job_quantity` for review; those pieces are still counted, as they were received.

### Output

`status` (`complete` / `partial` / `withheld`), `workers[]` (worker, name, earned, paid, advances, balance, pieces received, `holdsUnadjustedAdvance`, flags, jobs, `fingerprint`, `revision`), `conflicts[]`, `repeatedReceipts[]`, `caveats[]` (acceptance-set vocabulary), `evidence[]` (`source/collection/record` IDs), `lines[]` and `authorizedActions: []`. Fingerprints are stable per karigar (`karigar-balance:<id>`); `revision` changes when the evidence changes. Re-running is idempotent.

## What it never does

It never records a payment or advance, allocates an advance, edits a job or receipt, or messages a karigar. Worker names are data: shortened, flattened and stripped of anything shaped like a phone number.

## Evaluation wiring

`scripts/intelligence-acceptance/merchant-balances.mjs` (`workerBalances`) reads the production rows unchanged and calls the engine; `merchant-agents.mjs` routes the karigar question there. Case C5 passes in all three variants.

## Activation

Off. Enabling a karigar-pay capability (registry entry, Ask intent, role assignment) is a founder decision and was not made. A server reader would need to apply the Production ledger rules in `lib/server/production-workspace.ts` (worker ledger permission `view_external_worker_ledger`, branch grants). The design was **not** checked against the owner's Brain decisions (not reachable from this environment).

## Limitations and what was not verified

- The native Production ledger can allocate an advance against a payment (`allocate_worker_advance`). This engine subtracts each payment and each advance once and does not model allocation, so an allocated advance recorded also as a payment would be subtracted twice. Not verified against the live ledger.
- Accepted versus received pieces, rework and loss are not distinguished: the benchmark pays per piece received.
- Single currency (INR paise). Units other than pieces are not handled.
- No real merchant data was used.

## Reproduction

```sh
npm run test:agents:balances
npm run test:intelligence:merchant
npm run -s eval:intelligence:merchant
```
