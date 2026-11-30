# Remaining provider work and coordination items

## Coordination items (need another agent's decision)

| # | With | Item | What the code does until then |
| --- | --- | --- | --- |
| C1 | Agent 2 | `NormalizedRecord.evidenceQuality` has no `synthetic` value, and Connect's `provider_report` grade has no normalized equivalent | Synthetic records use `source_native` plus `attributes.evidence_synthetic = "true"`, and they only ever go to the isolated synthetic destination. `provider_report` maps down to `file_import` |
| C2 | Agents 1 and 2 | Canonical provider name versus Connect adapter id (`shopify.research` → `shopify`) | `CANONICAL_PROVIDER` table in `lib/provider-normalizers/index.ts`. `synthetic.shiprocket` maps to `shiprocket` (accounts are `SYN-SR-*`) |
| C3 | Agent 2 | Shiprocket sends no currency. The contract says currency is never defaulted | INR from Shiprocket's API documentation, recorded on every record and report. If refused, the fix is to change the constant to emit `unknown` |
| C4 | Agent 2 | No link method for "a deterministic key whose semantics are not yet established". `proposeLink` refuses `deterministic_key` without semantics | Candidates use `probabilistic` with confidence 0.9 (one possible target) or 0.5 (several). Never verified without review |
| C5 | Agent 2 | No canonical kind for Shopify locations, discount definitions, Razorpay orders, disputes, Shiprocket weight discrepancies, wallet or channels | Recorded as `no_canonical_kind:*` issues. The originals stay in Connect |
| C6 | Agent 2 | Party keys need a tenant HMAC key, and its custody is undecided | Customers are not mapped. Repeat-purchase is not offered |
| C7 | Agents 1 and 2 | `privacy_purge` is emitted by Connect 1.2 and not accepted by Agent 2's consumer | Applied here as a consent-scoped purge |
| C8 | Agent 2 | Synthetic destination or test mode for end-to-end runs | `DestinationMode = "synthetic_isolated"`, in memory. Needs agreement before any persistent synthetic schema |
| C9 | Agent 2 | Rule semantics for Razorpay `notes.shopify_order_id` and Shiprocket `channel_order_id`. Which shop an id belongs to is not stated | Not established, so candidates only. A per-connection channel mapping (Shiprocket channel id → Shopify account), approved by a person, would let these become deterministic |
| C10 | Agent 1 | `evidence_source` returns `identityScope` from the dataset descriptor and `parentKey` from provenance. Parent-scoped Tally ids still carry the `parent:` prefix | Shopify inventory parent scope is built inside the normalizer from the payload, not taken from the envelope |

## Persistent projection (after acceptance)

1. Agent 2 approves the canon DDL and the founder approves installing it (not in the shared operational chain until then).
2. Write a `PostgresConnectTransport` that calls `research.pending_evidence`, `acknowledge_evidence` and `evidence_source` as `connect_projection`.
3. Write a `PostgresDestination` whose `transaction` is one database transaction: inbox row, subject upserts, versions, issues. Per-delivery advisory lock. Its role can only call canon functions.
4. Run the same acceptance file against it, with the synthetic destination as a separate schema.

## Subsequent providers

| Provider | Next normalizer | Notes and limitations already known |
| --- | --- | --- |
| Delhivery | `delhivery.v1.shipment`, `.tracking` → `shipment`, `tracking_event` | AWB is the identity; an order number is only a reference (canonical 02). Reuse `shipmentStage`. Known-AWB cohorts only; no full listing |
| Tally | `tally.xml.voucher` → `accounting_voucher` (signed amounts allowed), masters → `party`, stock items → `catalogue_variant`, closing stock → `inventory_snapshot` kind `accounting` | Blocked on C10 for child vouchers. Daily summaries need `summarizes` links before sales can be combined |
| Meta Ads | `meta.insights.daily` → `ad_daily` with `attributes.attribution` | Dataset-scoped identity (account, level, window, definition hash). Platform ROAS is an observed fact |
| Zoho Books | invoices and bills → `accounting_voucher` / `purchase_document` | Same signed-amount rules as Tally |
| CSV / Excel | `file.<report_type>` normalizers over attested report rows → provider `file`, `evidenceQuality: file_import` | Use these for Shiprocket COD remittance, freight invoices and bank statements, where APIs do not provide them. Needs separate authorization per file type |

Where a provider cannot supply a dataset, the report states it in `missing`. Bank receipt, COD remittance and actual freight invoices are the current examples.
