# Limitations that remain

These are accepted limits of the current providers and contracts. They are not a second lifecycle model.

| Item | Decision |
| --- | --- |
| Synthetic quality | `NormalizedRecord.evidenceQuality` has no `synthetic` value. Synthetic records are `file_import` plus `evidence_synthetic` and `evidence_origin`. Merchant mode refuses them. `provider_report` stays `file_import` with `evidence_grade`. |
| Provider names | Connect adapter ids such as `shopify.research` map through `CANONICAL_PROVIDER`. That table is the one mapping. |
| Shiprocket currency | The API sends none. Records use the documented INR constant. Other providers do not receive that default. Report currency is null when amounts disagree. |
| Unverified keys | `razorpay.notes.shopify_order_id` and `shiprocket.channel_order_id` are probabilistic candidates with semantics not established. They are never verified links. |
| Missing kinds | Locations, discount definitions, Razorpay orders, disputes, and Shiprocket wallet or channel objects stay `no_canonical_kind` issues. The originals remain in Connect. |
| Customers | No party HMAC and no customer mapping. Repeat purchase is not offered. |
| Privacy purge | The worker applies Connect 1.2 `privacy_purge` to the named consent. It does not change `acceptConnectEvent`. |
| Synthetic persistence | `synthetic_isolated` writes the local canonical tables and labels coverage synthetic. The draft SQL is not hosted. |
| Parent scope | The worker checks the envelope scope against `evidence_source`. Shopify inventory parent scope is still built in the normalizer. |
| Consent history | A bounded consent refuses a full collection scan. The fixture consents leave history bounds null. The report window is applied at read time. |
| Razorpay source time | The fixture payments carry no `sourceUpdatedAt`. Consent on those subjects follows collection time and cannot override a dated source. |
| Head of line | `pending_evidence` has no offset. The worker scans ahead of its batch and leaves held rows unacknowledged. |
