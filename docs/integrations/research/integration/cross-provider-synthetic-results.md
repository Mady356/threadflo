# Cross-provider synthetic research results

Measured 2026-11-27T21:45:27.660Z. Status: **PASS**. All source data is synthetic.

Research tenant: `28180fa3-d85b-4499-94b9-bb099448422c` (Synthetic Merchant One). The helper used the authenticated Explorer API over worker-collected datasets and created comparison evidence only.

| Check | Measured result | Interpretation |
|---|---|---|
| CP01 — One Shopify order has multiple aggregator shipments | left_only: 3; one_to_many: 1; right_missing_key: 3 | A merchant order reference can identify several shipments. It does not collapse split, return or replacement shipments into a sale. |
| CP02 — Duplicate payment-order hints remain ambiguous | left_only: 3; one_to_many: 1; right_missing_key: 4 | Two native Razorpay order IDs carry the same Shopify GID hint; one is unpaid. This reference alone cannot establish a second sale or payment. |
| CP03 — Native transaction payment IDs locate payment evidence | one_to_one: 3; right_only: 8; left_missing_key: 2 | A native payment identifier supplies stronger candidate evidence than equal amount. Authorization/capture rows and refunds still require their own interpretation. |
| CP04 — Captured standalone payments have no provider order reference | one_to_one: 3; right_only: 2; many_to_one: 1; left_missing_key: 4 | A captured payment without order_id stays missing-key evidence. Equal amounts do not authorize assigning it to the Shopify order. |
| CP05 — Duplicate accounting SKUs do not identify one stock item | one_to_one: 2; many_to_many: 1; left_missing_key: 1; right_missing_key: 1 | Self-comparison exposes duplicate SKU cohorts and missing SKU values without changing any stock item. |
| CP06 — Native accounting article references cross systems | left_only: 5; left_missing_key: 2; right_missing_key: 5 | Shared article references are candidates; different names/SKUs and missing references remain visible. Tally GUIDs and Zoho item IDs stay separate. Measured full-scan list summaries omit Zoho custom_fields, so no article relationship can be established from this evidence tier. Detail collection is a separate required investigation. |
| CP07 — Accounting voucher references versus payment-order receipts | left_only: 6; one_to_one: 1; right_only: 3; left_missing_key: 15; right_missing_key: 1 | Voucher text and payment-order receipt text are literal references, not an adopted settlement or bank receipt. |
| CP08 — Accounting invoice references versus payment-order receipts | left_only: 3; right_only: 4; left_missing_key: 1; right_missing_key: 1 | Exact reference agreement or absence is measured; missing or differently formatted references are not fabricated. |
| CP09 — Aggregator and carrier overlap through native AWB evidence | left_only: 4; one_to_one: 1; right_only: 2 | The same waybill is overlapping evidence of a shipment, not two expenses. Aggregator/carrier statuses, timestamps and order references retain their original meanings. |
| CP10 — Online and accounting SKU coverage remains partial | left_only: 1; one_to_one: 1; right_only: 2; left_missing_key: 1; right_missing_key: 1 | A shared synthetic SKU does not imply complete product coverage. Unmatched, duplicate and missing SKUs remain evidence for review. |

Exact evidence pins:

- **CP01** comparison `75033704-f46e-4b8e-aee3-3abf4e399173`: datasets `6e7794c6-c4b3-412c-84ce-298fc5720d7d` / `108beb6a-b5c9-4939-976c-49153d59704c`; complete runs `8d366fed-a396-438a-a79b-275738afb092` / `e320b4ff-5a0c-4bb5-adc3-aa2cd10e051b`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP02** comparison `fa6455cd-1b25-428b-8ca4-7ccf92f59ca4`: datasets `6e7794c6-c4b3-412c-84ce-298fc5720d7d` / `988f45c8-bd6b-4341-bc24-018e2d3a01ff`; complete runs `8d366fed-a396-438a-a79b-275738afb092` / `7b098d3d-5e56-4785-8e6d-a6e21d81788b`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP03** comparison `17857518-54a8-457a-9764-d52a2bb6624a`: datasets `6e7794c6-c4b3-412c-84ce-298fc5720d7d` / `047014a6-14d1-4fe5-a077-e8ff64f81fb1`; complete runs `8d366fed-a396-438a-a79b-275738afb092` / `4fffe488-e12b-466d-8543-b54869c788ae`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP04** comparison `65ddb06e-c29e-4608-9679-a38d3566cec9`: datasets `047014a6-14d1-4fe5-a077-e8ff64f81fb1` / `988f45c8-bd6b-4341-bc24-018e2d3a01ff`; complete runs `4fffe488-e12b-466d-8543-b54869c788ae` / `7b098d3d-5e56-4785-8e6d-a6e21d81788b`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP05** comparison `109cc16b-228d-44ef-88cc-4cc781fbc001`: datasets `7544e2f0-1f73-4436-9eac-8128802b3efb` / `7544e2f0-1f73-4436-9eac-8128802b3efb`; complete runs `26911a0f-3ddb-4727-a8c2-f61c5a11370a` / `26911a0f-3ddb-4727-a8c2-f61c5a11370a`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP06** comparison `7e34b37b-e824-42f0-b7f7-26bca22eae9d`: datasets `344e44f5-e6dd-4549-80f7-21d696ba7e3c` / `7544e2f0-1f73-4436-9eac-8128802b3efb`; complete runs `4c377386-9a40-4ca3-b8ca-509dab2493bb` / `26911a0f-3ddb-4727-a8c2-f61c5a11370a`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP07** comparison `5fdcb3c5-77b9-41b3-a6e2-52502897d47f`: datasets `bedfd8e5-b143-4351-a520-3110f9a7e7fa` / `988f45c8-bd6b-4341-bc24-018e2d3a01ff`; complete runs `b16ff22e-687f-4d8c-a40a-1c2664d13dc1` / `7b098d3d-5e56-4785-8e6d-a6e21d81788b`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP08** comparison `42f54e57-f13e-42fa-b23b-9a89febb236a`: datasets `ef9a3720-8656-4191-8004-2b6a6d5dfa46` / `988f45c8-bd6b-4341-bc24-018e2d3a01ff`; complete runs `554a5c78-43ab-4fec-8f91-679148404755` / `7b098d3d-5e56-4785-8e6d-a6e21d81788b`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP09** comparison `38d91696-db58-479a-b1b6-b94e370e7e33`: datasets `108beb6a-b5c9-4939-976c-49153d59704c` / `128435a8-e6bb-4efa-a396-b43c86e7a8a7`; complete runs `e320b4ff-5a0c-4bb5-adc3-aa2cd10e051b` / `53d77a47-2e75-44b0-8a9d-be042ccbd2c1`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.
- **CP10** comparison `23c8557a-5b69-4e52-83e8-b722b3da52f6`: datasets `cd2eb9a0-f2c8-4149-9f71-ebc69fe36b40` / `7544e2f0-1f73-4436-9eac-8128802b3efb`; complete runs `88b23037-1c16-4a2c-8d7f-ce456bbbd429` / `26911a0f-3ddb-4727-a8c2-f61c5a11370a`. Each result row retains exact native record and immutable content-version IDs in the JSON evidence.

Native reference examples:

- **shopify**: record `7a933059-3dc1-4946-8c65-c4364362dcb4`, version `b55bf5f8-0919-4654-ae1e-7cd081a96d66`, native reference values `{"id":"gid://shopify/Order/7001","name":"#1001","createdAt":"2026-11-26T00:00:00.000Z","financialStatus":"PAID","amount":{"shopMoney":{"amount":"4800.00","currencyCode":"INR"},"presentmentMoney":{"amount":"4800.00","currencyCode":"INR"}},"transactions":[{"id":"gid://shopify/OrderTransaction/7001","kind":"SALE","status":"SUCCESS","gateway":"razorpay","amountSet":{"shopMoney":{"amount":"4800.00","currencyCode":"INR"},"presentmentMoney":{"amount":"4800.00","currencyCode":"INR"}},"paymentId":"pay_SYNab12cd34ef56","processedAt":"2026-11-26T00:00:00.000Z"}],"tracking":[{"id":"gid://shopify/Fulfillment/7001","status":"SUCCESS","deliveredAt":"2026-11-26T06:00:00.000Z","trackingInfo":[{"number":"‹masked text · 13 chars›","company":"‹masked text · 9 chars›"}]}]}`.
- **razorpay**: record `82bc67b0-b1e2-4cc9-b4d8-24b9c97dd0d9`, version `1c43e048-8d8f-49e4-821d-7d1902a53d08`, native reference values `{"id":"pay_SYNab12cd34ef56","orderId":"order_SYNab12cd34ef56","amountMinor":480000,"currency":"INR","status":"captured"}`.
- **sameAmountStandalone**: record `6aa83467-3d6b-4981-8e3c-dd668ae1deb5`, version `9ee36805-b227-438e-ba54-67f3b40afb4b`, native reference values `{"id":"pay_SYNstandalone01","orderId":null,"amountMinor":480000,"status":"captured"}`.
- **tally**: record `52cdba45-6406-433a-aa12-2de8cfb21ff5`, version `214f5b6a-4004-46e0-9090-520c12ba09a6`, native reference values `{"guid":"syn-vch-os-1001","date":"20250515","reference":"SHOPIFY #1001","narration":"Shopify order #1001; Razorpay pay_SYNab12cd34ef56"}`.
- **zoho**: record `e1e9867d-e184-4fdf-b4c5-4b33255b298e`, version `bb032a74-019c-4cb6-8b3a-00aa68940e55`, native reference values `{"invoiceId":"4600000000005001","date":"2025-05-12","reference":"SHOPIFY #2001","total":{"$rawNumber":"5040.00"}}`.
- **shiprocket**: record `4432cb5d-ddc6-4214-8e6a-7f6090873d53`, version `4c774d71-0837-444f-9c36-54c61d71521c`, native reference values `{"orderId":"1001","channelOrderId":"gid://shopify/Order/7001","awb":"‹masked text · 13 chars›","paymentMethod":"COD","status":"DELIVERED","deliveredDate":"2026-11-20 18:00:00"}`.
- **delhivery**: record `0a6d92af-6104-4be0-8156-1be737bdc981`, version `e49fda1d-5939-4fe7-a637-1e5d95eb958e`, native reference values `{"awb":"‹masked text · 13 chars›","reference":"SHOPIFY-SYN-1001","orderType":"COD","codAmount":"1200.00","status":{"Status":"Delivered","StatusType":"DL","Instructions":"‹masked text · 24 chars›","StatusDateTime":"2026-11-21T17:00:00+05:30","StatusLocation":"‹masked text · 22 chars›"},"deliveredDate":"2026-11-21T17:00:00+05:30"}`.

Split-shipment candidate evidence (all matching native references retained):

- Native shipment `2002`: record `d8ee4930-d71f-46f1-b2db-ea3e8037d4cb`, version `5a311bb4-3e2b-48bc-8766-96bd3c9526fd`, native values `{"orderId":"1001","channelOrderId":"gid://shopify/Order/7001","awb":"SYN-AWB-002","paymentMethod":"Prepaid","status":"IN TRANSIT"}`.
- Native shipment `9007199254740993`: record `4432cb5d-ddc6-4214-8e6a-7f6090873d53`, version `4c774d71-0837-444f-9c36-54c61d71521c`, native values `{"orderId":"1001","channelOrderId":"gid://shopify/Order/7001","awb":"‹masked text · 13 chars›","paymentMethod":"COD","status":"DELIVERED"}`.

Native fixture external IDs select examples only; all split-shipment candidates remain retained without source-authority adoption.
- **Meta adimages**: dataset `6253ad84-6767-4c41-be75-9072f7ed284a`, complete run `3f537938-a204-4a43-ab09-ebf7ab8c04cd`, 16 records; sample record `2ef3222e-d5ad-41a9-8544-ed684421f887`, version `e4232f0d-a16b-4f41-af2d-9ea009f66acc`.
- **Meta campaigns**: dataset `fcf16675-b022-47ee-870f-fb8dc4cafa0e`, complete run `a4451480-0eca-4a19-a043-8a8a45403074`, 4 records; sample record `61d0512b-c8bd-47a8-827c-43bc09e1c7bc`, version `32bf7328-fb9c-4fc9-8379-4e1f7206c3d9`.

- One-to-many shipment and duplicate payment-order hints remain explicit candidate evidence.
- A same-amount standalone payment remains unassigned when the native order reference is absent.
- Duplicate and missing accounting SKUs remain unresolved; article references do not replace native identities.
- Shopify paid status and aggregator/carrier COD labels are retained as source disagreement, without imposing one source's authority.
- Aggregator/carrier overlap does not create another expense, remittance or bank receipt.
- No record merge, operational stock/finance write, opening inventory adoption or source-authority decision was performed.

Campaign/ad aggregate evidence supplies channel context. It does not prove an order, customer, payment or receipt; no automatic attribution was attempted.

These are fixture observations, with no merchant-live or provider-sandbox verification. Native export compatibility, complete retained history, real entitlement boundaries and live access remain separately gated.

## Measured limits and source periods

The comparison counts above are observed results, not proposed relationships. CP06 found no article match because the collected Zoho list summaries omit `custom_fields`; a detail-level investigation remains required. CP08 found no exact invoice-reference match. The observed Zoho reference is `SHOPIFY #2001`, while the representative Tally voucher reference is `SHOPIFY #1001`.

Source periods also differ: the representative Shopify order was created at `2026-11-26T00:00:00.000Z`; the Tally voucher date is `20250515`; the Zoho invoice date is `2025-05-12`. These fixture references cannot establish a time-aligned transaction reconciliation. Source dates and identifiers were preserved rather than rewritten to force agreement.

Both native split-shipment payment labels, `Prepaid` and `COD`, remain attached to their own record/version pins. The explicit COD example is a selected fixture reference, and does not override the other shipment or the Shopify paid status.

The helper captured Meta context for 16 `adimages` records and 4 `campaigns` records. These context records do not prove an order, customer, payment, receipt or order-level attribution; no advertising-to-order join was adopted.

No native record, opening inventory, stock or financial transaction was merged or created. No source authority was finalized.
