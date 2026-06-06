import { readFileSync } from "node:fs";

const migration = readFileSync("supabase/migrations/004_backend_data_backbone.sql", "utf8");
const seed = readFileSync("supabase/seed_backend.sql", "utf8");

const requiredTables = [
  "business_groups", "company_entities", "users", "entity_access", "external_parties",
  "products", "product_components", "product_attributes", "media_assets", "media_links",
  "purchase_entries", "purchase_line_items", "inventory_locations", "inventory_units",
  "inventory_movements", "design_records", "khaka_records", "production_jobs",
  "production_job_events", "qc_records", "order_requests", "order_items", "customers",
  "customer_interactions", "sale_entries", "sale_line_items", "accounting_transactions",
  "export_batches", "accounting_warnings", "context_threads", "thread_messages",
  "legacy_erp_records", "legacy_links", "vocabulary_terms", "synonym_map",
  "business_settings", "raw_data_events", "activity_log", "feature_flags",
];

const requiredViews = [
  "product_current_status_view",
  "stock_by_location_view",
  "active_wip_view",
  "needs_attention_view",
  "product_lifecycle_timeline_view",
  "finance_export_ready_view",
];

const missingTables = requiredTables.filter((table) => !migration.includes(table));
const missingViews = requiredViews.filter((view) => !migration.includes(view));
const seedChecks = ["Ambala Fashion", "Main Workshop", "Main Store", "Blue Chanderi Saree", "raw_data_events", "activity_log"].filter((needle) => !seed.includes(needle));

if (missingTables.length || missingViews.length || seedChecks.length) {
  console.error(JSON.stringify({ missingTables, missingViews, missingSeedMarkers: seedChecks }, null, 2));
  process.exit(1);
}

console.log(JSON.stringify({
  migration: "ok",
  tables: requiredTables.length,
  views: requiredViews.length,
  seed: "ok",
}, null, 2));
