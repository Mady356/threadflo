import { Pool, types } from "pg";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
let pool: Pool | undefined;
export function intelligenceLocalDB() {
  const url = process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL;
  if (!url) return null;
  const p = new URL(url);
  if (
    process.env.NODE_ENV === "production" ||
    !["127.0.0.1", "localhost"].includes(p.hostname) ||
    !["/threadflo_intelligence_20261001", "/threadflo_intelligence_redesign_test"].includes(p.pathname)
  )
    throw Error("Intelligence fixtures require the isolated loopback database");
  return (pool ||= new Pool({
    connectionString: url,
    max: 8,
    types: {
      getTypeParser: (oid, format) =>
        oid === 1082
          ? (value: string) => value
          : types.getTypeParser(oid, format),
    },
  }));
}
export async function closeIntelligenceDB() {
  await pool?.end();
  pool = undefined;
}
const allowed = new Set([
  "products",
  "product_stock_cases",
  "product_stock_reviews",
  "product_stock_runs",
  "product_customer_observations",
  "product_stock_case_events",
  "product_stock_policies",
  "item_masters",
  "clothing_profiles",
  "customers",
  "intelligence_threads",
  "intelligence_runs",
  "intelligence_proposals",
  "intelligence_audit",
  "intelligence_reports",
  "intelligence_report_runs",
  "company_entities",
  "entity_access",
  "business_groups",
  "purchase_invoice_receipts",
  "purchase_entries",
  "sale_entries",
  "sales_orders",
  "sales_order_reservations",
  "order_ops_cases",
  "order_ops_history",
  "order_ops_actions",
  "order_ops_monitor",
  "sales_visits",
  "sales_visit_lines",
  "inventory_units",
  "inventory_locations",
  "production_jobs",
  "external_parties",
  "media_assets",
  "media_links",
  "user_profiles",
  "intelligence_insights",
  "intelligence_insight_states",
  "intelligence_insight_evaluations",
  "vision_documents",
  "document_extractions",
  // External Intelligence V1 (operator-only founder review).
  "businesses",
  "external_intelligence_investigations",
  "external_intelligence_runs",
  "external_intelligence_reviews",
  // Competitor intelligence store (public storefront data; no merchant records).
  "competitor_stores",
  "competitor_snapshots",
  "competitor_eval_runs",
  "competitor_eval_labels",
]);
/** Local-only adapter executes real PostgreSQL, not mocked success responses. */
export function intelligenceDB(): ReturnType<typeof createSupabaseAdminClient> {
  const local = intelligenceLocalDB();
  if (!local) return createSupabaseAdminClient();
  const identifier = (s: string) => {
    if (!/^[a-z_]+$/.test(s)) throw Error("Invalid SQL identifier");
    return '"' + s + '"';
  };
  function from(table: string) {
    if (!allowed.has(table)) throw Error("Unsupported Intelligence table");
    let columns = "*",
      operation = "select",
      patch: any,
      single = false,
      offset = 0,
      limit: number | undefined;
    const filters: { field: string; op: string; value: unknown }[] = [],
      orders: string[] = [];
    const field = (s: string) => {
      const [first, ...rest] = s.split(/(->>|->)/);
      let result = identifier(first);
      for (let i = 0; i < rest.length; i += 2)
        result += rest[i] + "'" + identifier(rest[i + 1]).slice(1, -1) + "'";
      return result;
    };
    const b: any = {
      select: (s = "*") => {
        columns = s;
        return b;
      },
      insert: (v: unknown) => {
        operation = "insert";
        patch = v;
        return b;
      },
      update: (v: unknown) => {
        operation = "update";
        patch = v;
        return b;
      },
      delete: () => {
        operation = "delete";
        return b;
      },
      order: (f: string, o: any = {}) => {
        orders.push(field(f) + (o.ascending === false ? " desc" : " asc"));
        return b;
      },
      range: (a: number, z: number) => {
        offset = a;
        limit = z - a + 1;
        return b;
      },
      limit: (n: number) => {
        limit = n;
        return b;
      },
      maybeSingle: () => {
        single = true;
        return b;
      },
      single: () => {
        single = true;
        return b;
      },
    };
    for (const [method, op] of Object.entries({
      eq: "=",
      neq: "<>",
      gte: ">=",
      lte: "<=",
      lt: "<",
      gt: ">",
      in: "any",
      is: "is",
      ilike: "ilike",
    }))
      b[method] = (f: string, v: unknown) => {
        filters.push({ field: f, op, value: v });
        return b;
      };
    b.then = (resolve: any, reject: any) => {
      const values: unknown[] = [];
      const param = (v: unknown) => {
        values.push(v);
        return "$" + values.length;
      };
      let sql = "";
      const selection =
        columns === "*" ? "*" : columns.split(",").map(field).join(",");
      if (operation === "insert") {
        const keys = Object.keys(patch);
        sql = `insert into ${identifier(table)}(${keys.map(identifier)}) values(${keys.map((k) => param(patch[k]))})`;
      } else if (operation === "update")
        sql = `update ${identifier(table)} set ${Object.entries(patch)
          .map(([k, v]) => `${identifier(k)}=${param(v)}`)
          .join(",")}`;
      else
        sql =
          operation === "delete"
            ? `delete from ${identifier(table)}`
            : `select ${selection} from ${identifier(table)}`;
      if (filters.length)
        sql +=
          " where " +
          filters
            .map((f) =>
              f.op === "is"
                ? `${field(f.field)} is ${f.value === null ? "null" : f.value === true ? "true" : "false"}`
                : f.op === "any"
                  ? `${field(f.field)}=any(${param(f.value)})`
                  : `${field(f.field)} ${f.op} ${param(f.value)}`,
            )
            .join(" and ");
      if (operation === "select") {
        if (orders.length) sql += " order by " + orders.join(",");
        if (limit !== undefined) sql += " limit " + Number(limit);
        sql += " offset " + Number(offset);
      } else sql += " returning " + selection;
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
    };
    return b;
  }
  return {
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (
        ![
          "intelligence_proposal_command",
          "intelligence_delete_thread",
          "intelligence_search_threads",
          "intelligence_recent_runs",
          "intelligence_report_source",
          "product_stock_operational",
          "product_stock_native_read",
          "product_stock_peer_scopes",
          "product_stock_prune_points",
          "product_stock_sales_audit",
          "product_stock_receipt_evidence",
          "product_stock_order_allocations",
          "product_stock_handoff_response",
          "product_stock_catalogue",
          "product_stock_enqueue",
          "product_stock_claim",
          "product_stock_finish",
          "product_stock_schedule",
          "product_stock_history_source",
          "product_stock_observe",
          "product_stock_policy_review",
          "product_stock_detect",
          "product_stock_case_command",
          "intelligence_record_outcome",
          "order_ops_case_command",
          "order_ops_monitor_command",
        ].includes(name)
      )
        throw Error("Unsupported RPC");
      try {
        const keys = Object.keys(args);
        const r = await local.query(
          `select ${identifier(name)}(${keys.map((k, i) => `${identifier(k)} => $${i + 1}`).join(",")}) result`,
          Object.entries(args).map(([key, value]) => name === "product_stock_observe" && ["p_findings", "p_days", "p_evaluable"].includes(key) ? JSON.stringify(value) : value),
        );
        return { data: r.rows[0].result, error: null };
      } catch (e) {
        return { data: null, error: { message: (e as Error).message } };
      }
    },
  } as unknown as ReturnType<typeof createSupabaseAdminClient>;
}
