import { Pool } from "pg";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { salesRpcValues } from "./sales-rpc-values";
let pool: Pool | undefined;
export function salesLocalDB() {
  const url = process.env.THREADFLO_SALES_TEST_DATABASE_URL;
  if (!url) return null;
  const parsed = new URL(url);
  if (
    process.env.NODE_ENV === "production" ||
    !["127.0.0.1", "localhost"].includes(parsed.hostname) ||
    !(
      parsed.pathname === "/threadflo_sales_20261001" ||
      /^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(parsed.pathname) ||
      /^\/threadflo_production_fixture_sales_bridge_[a-z0-9_]+$/.test(parsed.pathname)
    )
  )
    throw Error(
      "Sales test adapter requires the isolated loopback Sales database",
    );
  return (pool ||= new Pool({ connectionString: url, max: 6 }));
}
export async function closeSalesDB() {
  await pool?.end();
  pool = undefined;
}
const tables = new Set([
  "sales_order_attachments",
  "sales_order_attachment_claims",
  "production_execution_attachment_uploads",
  "sales_order_reference_assets",
  "sales_order_production_impacts",
  "sales_customer_custody",
  "sales_customer_custody_events",
  "sales_customer_service_invoices",
  "external_parties",
  "business_groups",
  "company_entities",
  "entity_access",
  "sales_visits",
  "sales_eway_evidence",
  "sales_receipts",
  "sales_collection_documents",
  "sales_return_documents",
  "sales_refund_documents",
  "sales_refund_payment_operations",
  "sales_visit_lines",
  "sales_visit_events",
  "sales_return_resolutions",
  "production_jobs",
  "production_orders",
  "inventory_locations",
  "products",
  "inventory_units",
  "purchase_line_items",
  "sale_line_items",
  "customers",
  "sale_entries",
  "media_assets",
  "item_masters",
  "item_tax_profiles",
  "alteration_requests",
  "item_design_colours",
  "retail_customer_challenges",
  "retail_customer_permissions",
  "sales_order_fulfilment_operations",
  "sales_order_source_matches",
  "sales_orders",
  "sales_order_revisions",
  "sales_amount_adjustments",
  "sales_adjustment_credit_grants",
  "sales_adjustment_credit_allocations",
]);
/** Development-only Postgres adapter. Same authorization/domain/RPC, real SQL persistence. */
export function salesDatabase(): ReturnType<typeof createSupabaseAdminClient> {
  const local = salesLocalDB();
  if (!local) return createSupabaseAdminClient();
  function from(table: string) {
    if (!tables.has(table)) throw Error("Unsupported Sales table");
    let columns = "*",
      offset = 0,
      limit: number | undefined,
      single = false;
    const filters: { field: string; op: string; value: unknown }[] = [],
      orders: { field: string; asc: boolean }[] = [];
    const field = (name: string) => {
      if (!/^[a-z_]+(?:\.[a-z_]+)?$/.test(name))
        throw Error("Invalid SQL field");
      return name.includes(".") ? name : `${table}.${name}`;
    };
    const builder: any = {
      select: (value = "*") => {
        columns = value;
        return builder;
      },
      eq: (f: string, v: unknown) => {
        filters.push({ field: f, op: "=", value: v });
        return builder;
      },
      neq: (f: string, v: unknown) => {
        filters.push({ field: f, op: "<>", value: v });
        return builder;
      },
      gt: (f: string, v: unknown) => {
        filters.push({ field: f, op: ">", value: v });
        return builder;
      },
      contains: (f: string, v: Record<string, unknown>) => {
        if (
          f !== "metadata" &&
          !(table === "production_jobs" && f === "workspace")
        )
          throw Error("Unsupported JSON field");
        filters.push({ field: f, op: "@>", value: JSON.stringify(v) });
        return builder;
      },
      lte: (f: string, v: unknown) => {
        filters.push({ field: f, op: "<=", value: v });
        return builder;
      },
      in: (f: string, v: unknown[]) => {
        filters.push({ field: f, op: "any", value: v });
        return builder;
      },
      order: (f: string, o: { ascending?: boolean } = {}) => {
        orders.push({ field: f, asc: o.ascending !== false });
        return builder;
      },
      range: (a: number, b: number) => {
        offset = a;
        limit = b - a + 1;
        return builder;
      },
      limit: (n: number) => {
        limit = n;
        return builder;
      },
      maybeSingle: () => {
        single = true;
        return builder;
      },
      then: (resolve: any, reject: any) => {
        const joined = columns.includes("!inner")
          ? table === "purchase_line_items"
            ? "purchase_entries"
            : "sale_entries"
          : null;
        const selected = joined
          ? `${table}.product_id,${table}.gst_rate`
          : columns === "*"
            ? `${table}.*`
            : columns.split(",").map(field).join(",");
        const values = filters.map((f) => f.value),
          where = filters
            .map(
              (f, i) =>
                `${field(f.field)}${f.op === "any" ? ` = any($${i + 1})` : ` ${f.op} $${i + 1}`}`,
            )
            .join(" and ");
        const sql = `select ${selected} from ${table}${joined ? ` join ${joined} on ${joined}.id=${table}.${joined === "purchase_entries" ? "purchase_entry_id" : "sale_entry_id"}` : ""}${where ? " where " + where : ""}${orders.length ? " order by " + orders.map((o) => field(o.field) + (o.asc ? " asc" : " desc")).join(",") : ""}${limit !== undefined ? ` limit ${Number(limit)}` : ""} offset ${Number(offset)}`;
        return local!
          .query(sql, values)
          .then((r) => ({
            data: single ? r.rows[0] || null : r.rows,
            error: null,
          }))
          .catch((e) => ({
            data: null,
            error: { message: e.message, code: e.code },
          }))
          .then(resolve, reject);
      },
    };
    return builder;
  }
  return {
    from,
    rpc: async (name: string, p: Record<string, unknown>) => {
      const custodyRpc = [
        "sales_v2_order_overview",
        "sales_v2_reference_version",
        "sales_v2_order_impact",
        "sales_v2_service_items",
        "sales_v2_custody_read",
        "sales_v2_custody_command",
      ].includes(name);
      if (
        !custodyRpc &&
        ![
          "sales_v2_attachment_reserve",
          "production_execution_attachment_reserve",
          "production_execution_attachment_version",
          "sales_v2_cancellation_review",
          "sales_v2_order_invoice_page",
          "sales_v2_order_pieces_page",
          "sales_v2_cancellation_version",
          "sales_v2_handover_confirmation_version",
          "sales_v2_held_delivery_choice_version",
          "sales_v2_reservation_balance_version",
          "sales_v2_order_advance_page",
          "sales_v2_advance_aftercare_state",
          "sales_v2_advance_aftercare_operation",
          "sales_v2_advance_management_state",
          "sales_v2_advance_management_targets",
          "sales_v2_advance_management_operation",
          "sales_v2_attachment_version",
          "sales_v2_remaining_basis",
          "sales_v2_purchase_candidates",
          "sales_v2_order_worklist",
          "sales_v2_service_worklist",
          "sales_v2_order_work_state",
          "sales_v2_draft_worklist",
          "sales_v2_variant_version",
          "sales_v2_initial_advance_version",
          "sales_v2_order_with_initial_advance",
          "sales_v2_purchase_candidates_page",
          "sales_v2_purchase_unavailable_page",
          "sales_v2_fulfilment_version",
          "sales_v2_order_fulfilment",
          "sales_v2_fulfilment_command",
          "sales_v2_customer_credits",
          "sales_v2_store_credit_history",
          "sales_v2_finance_version",
          "sales_v2_optional_refund_reference_version",
          "sales_v2_financial_state",
          "sales_v2_exchange_links",
          "sales_v2_adjust_amount",
          "sales_visit_command",
          "item_gst_groups",
          "item_gst_group",
          "confirm_item_gst",
          "sales_refund_state",
          "sales_refund_payment_command",
          "sales_customer_create",
          "customer_master_create",
          "customer_master_directory",
          "party_account_read",
          "sales_order_command",
          "manage_sales_draft",
          "customer_profile_command",
          "sales_return_disposition_command",
          "sales_manual_alterations_version",
          "retail_colour_command",
          "retail_stock_rows",
          "sales_catalogue_stock_summary",
          "retail_stock_rows_v2",
          "retail_sales_version",
          "retail_customer_version",
          "retail_workflow_version",
          "retail_customer_challenge",
          "retail_verified_customer",
        ].includes(name)
      )
        throw Error("Unsupported Sales RPC");
      try {
        const values = salesRpcValues(name, p),
          keys = Object.keys(p);
        if (keys.some((k) => !/^p_[a-z_]+$/.test(k)))
          throw Error("Invalid RPC parameter");
        const r = await local.query(
          `select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")}) result`,
          values,
        );
        return { data: r.rows[0].result, error: null };
      } catch (e) {
        return {
          data: null,
          error: {
            message: e instanceof Error ? e.message : "Database error",
            code: (e as { code?: string }).code,
          },
        };
      }
    },
  } as unknown as ReturnType<typeof createSupabaseAdminClient>;
}
