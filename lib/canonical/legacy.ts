/**
 * The seven stores named in the architecture audit do not all identify the
 * same kind of thing. Views may expose the identity stores. None of them is
 * rewritten by this contract.
 */
export type LegacyParticipation = "identity_view" | "configuration" | "merchant_code" | "vocabulary";

export const LEGACY_IDENTITY_MECHANISMS: Array<{
  store: string;
  migration: string;
  participation: LegacyParticipation;
  why: string;
}> = [
  {
    store: "legacy_links",
    migration: "004_backend_data_backbone.sql",
    participation: "identity_view",
    why: "Links a legacy ERP record to a local entity. Readable as imported_legacy. Writers stay until a reviewed backfill.",
  },
  {
    store: "accounting_entity_links",
    migration: "008_accounting_integrations.sql",
    participation: "identity_view",
    why: "Remote id is a sync map unique on the local entity, not on the external id. Expose the remote side as a candidate identity. Do not replace the push map.",
  },
  {
    store: "erp_mappings",
    migration: "053_threadflo_bridge.sql",
    participation: "configuration",
    why: "Ledger and location configuration, not an entity identity. It stays out of external_identities.",
  },
  {
    store: "bridge_source_records",
    migration: "058_bridge_identity_baseline.sql",
    participation: "identity_view",
    why: "Reviewed source identity. connection_scope already carries the company. Keep the review workflow; do not copy rows.",
  },
  {
    store: "bridge_shop_links",
    migration: "075_bridge_shop_import.sql",
    participation: "identity_view",
    why: "Primary key is business, company GUID, dataset and source id. Company GUID is the account, not the connection.",
  },
  {
    store: "purchase_item_code_map",
    migration: "037_purchase_share_post.sql",
    participation: "merchant_code",
    why: "Supplier item code and business code. A merchant identifier scoped by supplier, not a provider identity.",
  },
  {
    store: "item_colour_code_aliases",
    migration: "063_resolve_item_colours.sql",
    participation: "vocabulary",
    why: "Colour-code aliases for an existing product. Vocabulary, not an external account identity.",
  },
];
