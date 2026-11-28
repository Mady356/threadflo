# TallyPrime and Zoho Books research

[PR #47](https://github.com/Mady356/threadflo/pull/47) implements INT-RESEARCH-04 on the worker-only foundation, now reconciled through `c6ab7201` (research migrations 003/005/006, contract v1). Evidence is synthetic or documented. No real merchant, attached Windows device, Tally company or Zoho organization participated in this verification. See the [completion and release boundary](11-completion-round.md).

| Provider | Coverage in this branch |
|---|---|
| TallyPrime | 13 datasets across company, items, locations, accounting masters, vouchers, bill-wise balances and parent-scoped batches. The ordinary local worker injects a scoped synthetic channel. Experimental production HTTP/SQL/native transport code is retained for review, with both HTTP endpoints unconditionally unavailable. |
| Zoho Books | 20 datasets across eight regional adapters. The shared worker authenticates a single organization per connection, supports authenticated organization choice and requires provider-reported READ scopes. Invoice PDFs, bill attachments and expense receipts have separate read paths. |
| Zoho Inventory | Discovery of warehouse, lot, variant, receipt, fulfillment, transfer, adjustment and Books overlap evidence. |

A Bridge test installation first requires independently verified requester/run authority and release review; legacy feature flags and company bearer tokens cannot open these endpoints. The reviewed SQL and Windows engine, desktop allowlist, scoped company grant, retention cleanup and consent are additional prerequisites. Zoho needs a dedicated regional OAuth registration and acceptable proof of the actual effective grant. Standard documented token examples omit that proof. Native report handling uses the existing authorized file upload workflow.

- [Source and evidence classes](01-sources.md), [endpoint matrix](02-endpoints-permissions.md) and [dataset identity](03-datasets-identity.md)
- [Bridge channel and dependencies](04-tally-bridge-design.md), [history and report provenance](05-history-reports-documents.md) and [connection prerequisites](07-onboarding-live-checklist.md)
- [E01–E10 results](06-experiments.md), [Zoho Inventory discovery](08-zoho-inventory-discovery.md) and [acceptance commands](10-acceptance.md)
- [Shared foundation coordination and remaining limits](09-limitations-coordination.md)
