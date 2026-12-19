# Receivables agent (first version)

Status: **design and offline implementation only.** Not registered in the live capability registry, not reachable from Ask, no route, no worker, no deployment. Test evidence below is from synthetic fixtures.

## Purpose

Answers "Which customers owe us money?" from Threadflo invoices and recorded payments. When an accounting system such as Zoho Books is connected and current, it checks each invoice by number and keeps any disagreement out of the amount owed.

## Engine

`lib/intelligence/receivables/balances.ts` exports `customerReceivables(input)`. It is a pure function with no I/O, clock or model call. Shared helpers (dedupe, paise parsing, name cleaning, freshness) are in `lib/intelligence/balance-records.ts`.

### Input (snapshot shape)

See `fixtures/agents/receivables/snapshot.json`.

| Field                | Meaning                                                                                                                                                                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `asOf`               | Snapshot instant (ISO). Used only to judge accounting freshness.                                                                                                                                                                                |
| `today`              | Today in the business's reporting timezone (`YYYY-MM-DD`). Used only for "overdue".                                                                                                                                                             |
| `native.invoices[]`  | `id`, optional `number` (defaults to `id`), `customer`, `total`, optional `returned`, `paid`, optional `dueOn`, optional `status`. Money is integer paise (number or bigint-string).                                                            |
| `native.customers[]` | `id` and `name` only. Contact fields are not part of the type; the evaluation adapter never passes them.                                                                                                                                        |
| `accounting`         | `null` when never connected. Otherwise `source`, `collection`, `connection` (`connected` / `disconnected` / `not_connected`), `permitted`, `domain`, `observedAt`, `maxAgeHours`, `invoices[]` (`id`, `number`, `status`, `balance`, `paidOn`). |

### Rules

- Outstanding per invoice = total − returned − recorded/applied payments, matching the native customer-balance report in `lib/server/intelligence-reports.ts` (the `payments` report). Cancelled, void and draft invoices are excluded.
- An overpaid invoice is listed under `credits`. It is never netted against another invoice, so a credit is not counted twice.
- "Overdue" applies only when a due date is recorded and has passed. Undated balances are called outstanding.
- Supplier payables are out of scope and never netted.
- With a **current** accounting source, each invoice is matched by number:
  - Same balance on both sides: owed (both records cited).
  - Different balance, including Zoho paid while Threadflo shows due, or Threadflo settled while Zoho shows due: the customer is listed in `conflicting` with both values. That amount is **not** counted as owed. Caveat `source_conflict:<native>|<accounting>`.
  - An accounting number that appears on two differing records is treated as unclear (`accountingPaise: null`), never as agreement.
  - An invoice absent from accounting stays owed and is listed in `notInAccounting`.
- Accounting **disconnected**: Threadflo balances with `source_missing:<accounting>`. **Stale**: Threadflo balances with `source_stale:<accounting>` and the last sync time in the text. **Not permitted** for the asking staff member: nothing is read from it, Threadflo balances with `permission:<domain>`. **Never connected**: Threadflo balances without a gap (Threadflo is then the only book of record).
- One invoice ID synced twice with identical content counts once. The same ID with different content, or an unreadable amount, withholds the whole answer (`status: "withheld"`, `source_conflict:<native>`).

### Output

`status` (`complete` / `partial` / `withheld`), `owing[]` (customer, name, amount, overdue part, invoices, `fingerprint`, `revision`), `conflicting[]` (customer, name, invoices with both values), `credits[]`, `notInAccounting[]`, `accounting` (state and last sync), `conflicts[]`, `caveats[]` (in the acceptance-set vocabulary), `evidence[]` (`source/collection/record` IDs), `lines[]` (merchant-readable text) and `authorizedActions: []`.

Fingerprints are stable per customer (`receivable:<id>`, `receivable-conflict:<id>`); `revision` changes when the evidence behind them changes. Re-running on the same input gives the same result.

## What it never does

It never writes or edits invoices or payments, marks anything paid, posts to accounting, contacts a customer, or chooses between two disagreeing systems. Customer names are treated as data: they are shortened, flattened to one line and anything shaped like a phone number is removed. Phone numbers are never an input.

## Evaluation wiring

`scripts/intelligence-acceptance/merchant-balances.mjs` (`customerBalances`) reads the permission-filtered rows and passes them to the engine unchanged, so repeats and contradictions reach the engine. It is called from `merchant-agents.mjs` for the receivables question. Case B5 passes in all three variants.

## Activation

Off. Nothing calls this engine outside tests and the offline evaluation. Before it could serve merchants:

- The founder must decide to register and enable a receivables capability in `lib/intelligence/capabilities.ts` and the Cash & Reconciliation role in `lib/intelligence/agent-roles.ts`. This change deliberately does **not** do that.
- A server reader that derives `paid` from Sales visit payments exactly as the native report does, and an authorised accounting connection, would be needed.
- The design was **not** checked against the owner's Brain decisions (not reachable from this environment).

## Limitations and what was not verified

- The benchmark rows carry one recorded `paid` per invoice. The native report's derivation from Sales visits, returns and applied credits was not exercised.
- Partial Zoho payments are compared only as balances; payment dates and methods are not reconciled.
- Matching is by exact invoice number. Renumbered or prefixed numbers in accounting appear as "not in accounting".
- No real merchant data, Zoho export or live connection was used.

## Reproduction

```sh
npm run test:agents:balances          # engine unit tests (receivables and karigar)
npm run test:intelligence:merchant    # owner-question adapter, including merchant-balances.test.mjs
npm run -s eval:intelligence:merchant # 38/38 on the acceptance set
```
