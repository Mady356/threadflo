# 08 Zoho Inventory discovery (no adapter built)

Discovery only, as instructed. The sources are the Zoho Inventory API v1 introduction, OAuth, transfer orders and inventory adjustments pages, read 2026-11-27 as extracted summaries. See [01](01-sources.md).

| Question | Finding | Status |
|---|---|---|
| Separate API? | Yes. `https://www.zohoapis.<dc>/inventory/v1/…`, with its own scopes `ZohoInventory.<family>.<OP>`. The page also shows `/v3` in examples. | DO; version UC |
| What Books exposes on its own | Items (sku, rates, HSN, custom fields, per-location stock), contacts, sales and purchase documents, payments, expenses, banking | DO/SV |
| What needs Zoho Inventory | Transfer orders between locations; inventory adjustments (quantity and value, with reasons and approvals); packages and shipments (fulfilment); purchase receives (goods receipt separate from the bill); move orders and putaways; bins | DO |
| Additional warehouse, batch and cost-lot information | Multi-warehouse `from/to_warehouse_id` when enabled. Batches, serial numbers and bin locations are listed in the summary but their endpoints were not confirmed. | DO (transfer/adjust), UC (batch/serial) |
| Do overlapping records share native IDs with Books? | **Not confirmed.** Zoho markets Books and Inventory as one "Finance" organization, and items appear in both. The pages read do not state that `item_id`, `invoice_id` or `organization_id` are identical across the two APIs. | UC |
| Permissions | READ per family (items, compositeitems, inventoryadjustments, transferorders, salesorders, packages, shipmentorders, purchaseorders, purchasereceives, bills). The documented example scope is `ZohoInventory.FullAccess.all`, which **must not** be used. | DO |
| Plan requirements | Rate limits mirror Books: 100/min per org, plan-based daily limits. Multi-warehouse, batch and serial tracking are plan or feature dependent. | DO (limits), UC (features) |
| Duplication risks | Sales orders, invoices, purchase orders and bills exist in both APIs. If both adapters are built, the same document could be collected twice under two providers. Identity overlap must be confirmed live, and the comparison engine used to detect it, before any merge decision. | Assessment |

**Recommendation.** Before deciding on a `zoho.inventory.<dc>` adapter:

1. With authorization, read one test organization's item and invoice through both APIs, and confirm whether the ids match.
2. Confirm the batch, serial and transfer endpoints, and the plan gates.

An Inventory adapter would fill E01, E03 and part of E07 for Zoho merchants. It needs approval first.
