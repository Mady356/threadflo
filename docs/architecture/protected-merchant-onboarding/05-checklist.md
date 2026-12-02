# Merchant onboarding checklist

Use fictional values until the founder enables one named business. OAuth approval is not this checklist.

1. Confirm the operational business id from the authenticated business record. An unmatched id is `unauthorized_business`.
2. Record the operator who is authorizing the enrollment.
3. Choose one provider: Shopify or Razorpay. Shiprocket stays `read_only_unproven`.
4. Verify the provider account id and host. A blank account matches nothing.
5. List datasets and capabilities. An empty list matches nothing.
6. List permissions. Shopify defaults to `read_products`, `read_orders`, `read_locations`, `read_inventory`. Add `read_all_orders` only after Shopify has approved it and the history needs it. Razorpay is `read_only` only.
7. Set the history window, purpose, retention date, subprocessors, and sensitive-data flag.
8. Complete provider OAuth or token setup on the existing connection flow. The stage may then move from `requested` to `verified_account`, then `approved_collection` after the consent row is bound.
9. Bind the consent business to the tenant. Do not collect before `collection_consent_ok` is true for that account, dataset, and window.
10. Leave `owner_enabled` false and `connect_pilot_gate` closed. `active_access` still does not collect while the gate is closed.
11. For a file instead of an API, ingest through the existing CSV or Excel path with a declared source, purpose, and logical dataset key. Do not send it through Purchase invoice extraction.
