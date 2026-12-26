import { isConflictCode } from "@/lib/server/conflict-code";
import { branchTimezone } from "@/lib/threadflo/business-calendar";
import { assertDraftVisible, visibleProductionJob } from "./store-record-visibility";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { Pool } from "pg";
import { AuthError } from "./auth";
import { loadBranchFacts, uuidPattern as UUID, type BranchGrantFact } from "./operational/branch-facts";
import {
  requireOperationalActor,
  hashPayload,
  type OperationalActor,
} from "./operational/authz";
import { workerPartyTypes } from "@/lib/production/workers";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { reviewedOutputIdentities, verifyOutputIdentityReview } from "./production-output-identities";
import { canAccessFunction, type FunctionKey } from "@/lib/function-access";
import { costsFor, seesBuyingPrices } from "@/lib/buying-prices";
import {
  applyProduction,
  validWorkerAmount,
  blankJob,
  type Job,
  type Command,
  type Stock,
} from "@/lib/production/workspace";
let pool: Pool | undefined;
export function productionLocalDB() {
  const url = process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL;
  if (!url) return null;
  if (
    process.env.NODE_ENV === "production" ||
    !["127.0.0.1", "localhost"].includes(new URL(url).hostname)
  )
    throw Error(
      "Production test adapter requires development and a loopback database",
    );
  return pool || (pool = new Pool({ connectionString: url, max: 4 }));
}
export async function closeProductionDB() {
  await pool?.end();
  pool = undefined;
}
const tables = [
  "production_jobs",
  "production_job_events",
  "inventory_units",
  "inventory_movements",
  "inventory_locations",
  "products",
  "external_parties",
  "company_entities",
  "user_profiles",
  "entity_access",
  "operational_idempotency_keys",
  "media_assets",
  "media_links",
  "job_issue_slips",
  "job_receive_records",
  "production_orders",
  "production_plan_allocations",
  "production_execution_attachment_claims",
  "sales_order_attachments",
  "godown_transfers",
  "sales_orders",
  "sales_visits",
  "sales_visit_lines",
  "alteration_requests",
] as const;
type ProductionTable = (typeof tables)[number];
type ProductionAccessContext = {
  actor: OperationalActor;
  currentEntity: string;
  groupEntities: string[];
  permittedEntities: string[];
  grants: BranchGrantFact[];
};

const permissionFor = (action: string): FunctionKey =>
  (action === "worker" || action === "update_worker")
    ? "create_external_worker"
    : action === "move"
      ? "godown_transfer"
      : action === "receive" || action === "rework_return" || action === "write_off_material"
        ? "job_receive"
        : ["accept", "rework", "loss", "reconcile"].includes(action)
          ? "qc_check"
          : ["payment", "worker_advance", "allocate_worker_advance"].includes(action)
            ? "record_external_worker_payment_later"
            : "job_issue";

function assertProductionRole(a: OperationalActor, action: string) {
  const readable: FunctionKey[] = ["job_issue", "job_receive", "qc_check", "godown_transfer", "view_external_worker_ledger"];
  const allowed = action === "read"
    ? readable.some((key) => canAccessFunction(a.role, key))
    : canAccessFunction(a.role, permissionFor(action));
  if (!allowed)
    throw new AuthError("This Production action is not permitted for your role", 403);
}

function assertProductionEntity(context: ProductionAccessContext, entity: string, action = "read") {
  if (!UUID.test(entity) || !context.permittedEntities.includes(entity))
    throw new AuthError("Branch is not authorised", 403);
  const permission = permissionFor(action);
  if (context.grants.some((g) =>
    g.company_entity_id === entity &&
    (g.permissions?.view === false || (action !== "read" && g.permissions?.[permission] === false))
  )) throw new AuthError("Branch permission denied", 403);
}

export async function productionAccess(
  a: OperationalActor,
  entity: string,
  action = "read",
): Promise<ProductionAccessContext> {
  assertProductionRole(a, action);
  const { groupEntities, grants } = await loadBranchFacts(a, {
    includeGrants: true,
    local: productionLocalDB(),
    unavailableMessage: "Production storage is unavailable. Verify the Production workspace migration.",
  });
  const permittedEntities = ["owner", "admin", "manager"].includes(a.role)
    ? groupEntities
    : grants.filter((grant) =>
        grant.permissions?.view === true
      ).map((grant) => grant.company_entity_id);
  const context = { actor: a, currentEntity: entity, groupEntities, permittedEntities, grants };
  assertProductionEntity(context, entity, action);
  if (["worker_advance", "allocate_worker_advance", "payment"].includes(action) &&
      (!canAccessFunction(a.role, "view_external_worker_ledger") ||
       grants.some(g => g.company_entity_id === entity && g.permissions?.view_external_worker_ledger === false)))
    throw new AuthError("Worker history is not permitted for your role", 403);
  return context;
}

function productionPermissions(a: OperationalActor, entity: string, access: ProductionAccessContext) {
 const permitted=(key: FunctionKey)=>canAccessFunction(a.role,key) && !access.grants.some(g=>g.company_entity_id===entity && g.permissions?.[key]===false);
 return {issue:permitted("job_issue"),receive:permitted("job_receive"),createWorker:permitted("create_external_worker"),account:permitted("view_external_worker_ledger"),recordPayment:permitted("record_external_worker_payment_later"),move:permitted("godown_transfer"),approveRate:["owner","admin","manager"].includes(a.role)&&permitted("job_issue")};
}

export async function productionLimitedRows(
  table: ProductionTable,
  filters: Record<string, string | string[]> = {},
  options: { columns?: string; order?: string; ascending?: boolean; limit?: number; offset?: number } = {},
): Promise<any[]> {
  const local = productionLocalDB();
  const limit = Math.min(Math.max(options.limit || 50, 1), 250);
  const offset = Math.max(options.offset || 0, 0);
  if (local) {
    const entries = Object.entries(filters);
    const safe = (value: string) => {
      if (!/^[a-z_]+$/.test(value)) throw Error("Invalid field");
      return value;
    };
    const columns = (options.columns || "*").split(",").map((value) => value.trim() === "*" ? "*" : safe(value.trim())).join(",");
    const where = entries.map(([key, value], index) =>
      `${safe(key)}${Array.isArray(value) ? ` = any($${index + 1})` : ` = $${index + 1}`}`
    ).join(" and ");
    const order = options.order ? ` order by ${safe(options.order)} ${options.ascending === false ? "desc" : "asc"}` : "";
    return (await local.query(
      `select ${columns} from public.${table}${where ? ` where ${where}` : ""}${order} limit ${limit} offset ${offset}`,
      entries.map(([, value]) => value),
    )).rows;
  }
  let query: any = createSupabaseAdminClient().from(table).select(options.columns || "*");
  for (const [key, value] of Object.entries(filters))
    query = Array.isArray(value) ? query.in(key, value) : query.eq(key, value);
  if (options.order) query = query.order(options.order, { ascending: options.ascending !== false });
  const { data, error } = await query.range(offset, offset + limit - 1);
  if (error) throw new AuthError("Production storage is unavailable", 503);
  return data || [];
}

async function productionProjectedRows(
  table: ProductionTable,
  filters: Record<string, string | string[]>,
  columns: string,
  order?: string,
) {
  const local = productionLocalDB();
  const fields = columns.split(",").map((value) => value.trim());
  if (fields.some((value) => !/^[a-z_]+$/.test(value))) throw Error("Invalid field");
  if (order && !/^[a-z_]+$/.test(order)) throw Error("Invalid field");
  if (local) {
    const entries = Object.entries(filters);
    const where = entries.map(([key, value], index) =>
      `${key}${Array.isArray(value) ? ` = any($${index + 1})` : ` = $${index + 1}`}`
    ).join(" and ");
    return (await local.query(
      `select ${fields.join(",")} from public.${table}${where ? ` where ${where}` : ""}${order ? ` order by ${order}` : ""}`,
      entries.map(([, value]) => value),
    )).rows;
  }
  const rows: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    let query: any = createSupabaseAdminClient().from(table).select(columns);
    for (const [key, value] of Object.entries(filters))
      query = Array.isArray(value) ? query.in(key, value) : query.eq(key, value);
    if (order) query = query.order(order);
    const { data, error } = await query.range(offset, offset + 999);
    if (error) throw new AuthError("Production configuration is unavailable", 503);
    rows.push(...(data || []));
    if (!data || data.length < 1000) return rows;
  }
}

async function productionCustodyRows(groupEntities: string[], jobId: string) {
  if (!groupEntities.length) return [];
  const local = productionLocalDB();
  if (local) return (await local.query(
    "select * from inventory_units where company_entity_id=any($1) and metadata->>'productionJob'=$2",
    [groupEntities, jobId],
  )).rows;
  const { data, error } = await createSupabaseAdminClient().from("inventory_units").select("*")
    .in("company_entity_id", groupEntities).contains("metadata", { productionJob: jobId });
  if (error) throw new AuthError("Production custody is unavailable", 503);
  return data || [];
}

async function productionRecentMoves(businessId: string, entity: string) {
  const local = productionLocalDB();
  if (local) return (await local.query(
    "select response_snapshot from operational_idempotency_keys where business_id=$1 and operation='production_workspace' and status='committed' and response_snapshot->>'action'='move' and response_snapshot->>'entity'=$2 order by created_at desc limit 20",
    [businessId, entity],
  )).rows.map((row) => row.response_snapshot);
  const { data, error } = await createSupabaseAdminClient().from("operational_idempotency_keys")
    .select("response_snapshot,created_at").eq("business_id", businessId)
    .eq("operation", "production_workspace").eq("status", "committed")
    .contains("response_snapshot", { action: "move", entity })
    .order("created_at", { ascending: false }).limit(20);
  if (error) throw new AuthError("Recent Production moves are unavailable", 503);
  return (data || []).map((row) => row.response_snapshot);
}
export async function productionRows(
  table: (typeof tables)[number],
  filters: Record<string, string | string[]> = {},
) {
  const local = productionLocalDB();
  if (local) {
    const entries = Object.entries(filters);
    for (const [key] of entries)
      if (!/^[a-z_]+$/.test(key)) throw Error("Invalid field");
    return (
      await local.query(
        `select * from public.${table}${entries.length ? " where " : ""}${entries.map(([k, v], i) => `${k}${Array.isArray(v) ? ` = any($${i + 1})` : ` = $${i + 1}`}`).join(" and ")}`,
        entries.map(([, v]) => v),
      )
    ).rows;
  }
  const result: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    let query = createSupabaseAdminClient().from(table).select("*");
    for (const [k, v] of Object.entries(filters))
      query = Array.isArray(v) ? query.in(k, v) : query.eq(k, v);
    const { data, error } = await query
      .order(table === "operational_idempotency_keys" ? "created_at" : "id")
      .range(offset, offset + 999);
    if (error)
      throw new AuthError(
        "Production storage is unavailable. Verify the Production workspace migration.",
        503,
      );
    result.push(...(data || []));
    if (!data || data.length < 1000) return result;
  }
}
/** The person's name beside their ID, so a loss or a rate shows who wrote it down. */
export async function productionActorName(a: OperationalActor): Promise<string | undefined> {
  const rows = await productionLimitedRows("user_profiles", { user_id: a.userId, business_id: a.businessId },
    { columns: "full_name", limit: 1 }).catch(() => []);
  return String(rows[0]?.full_name || "").trim().slice(0, 120) || undefined;
}
export async function productionActor(request: Request) {
  if (
    request.method !== "GET" &&
    request.headers.get("origin") &&
    request.headers.get("origin") !== new URL(request.url).origin
  )
    throw new AuthError("Cross-origin request denied", 403);
  if (productionLocalDB()) {
    // Test-only: a random secret injected by the isolated browser harness, never a role supplied by the browser.
    const expected = process.env.THREADFLO_PRODUCTION_TEST_TOKEN || "",
      cookie = /(?:^|;\s*)threadflo_production_test_token=([^;]+)/.exec(request.headers.get("cookie") || "")?.[1],
      // Header for the browser harness; cookie for a person using the isolated server (set by /api/dev/local-session).
      actual = request.headers.get("x-production-test-token") || (cookie ? decodeURIComponent(cookie) : "");
    if (
      !expected ||
      actual.length !== expected.length ||
      !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
    )
      throw new AuthError("Local test authentication required", 401);
    // A combined Sales/Production E2E fixture uses Sales' fixed fictional
    // scope. The selection comes only from the guarded server database URL,
    // never from a browser role/actor parameter or a hosted session.
    const sharedSalesFixture=/^\/(?:threadflo_sales_v2_test_|threadflo_production_fixture_sales_bridge_)[a-z0-9_]+$/.test(new URL(process.env.THREADFLO_PRODUCTION_TEST_DATABASE_URL!).pathname);
    const productionRole=sharedSalesFixture&&process.env.THREADFLO_PRODUCTION_TEST_ROLE==='production';
    return {
      userId: productionRole?'20000000-0000-4000-8000-000000900001':`${sharedSalesFixture?"2":"0"}0000000-0000-4000-8000-000000000001`,
      businessId: `${sharedSalesFixture?"2":"0"}0000000-0000-4000-8000-000000000002`,
      businessGroupId: `${sharedSalesFixture?"2":"0"}0000000-0000-4000-8000-000000000003`,
      role: productionRole?'production':"owner",
      isDemo: true,
    } as OperationalActor;
  }
  return requireOperationalActor({ write: request.method !== "GET" });
}
export async function productionScope(
  a: OperationalActor,
  entity: string,
  action = "read",
) {
  return (await productionAccess(a, entity, action)).permittedEntities;
}
export async function productionData(a: OperationalActor, entity: string) {
  const permitted = await productionScope(a, entity);
  const [jobs, locations, products, workers, entities] = await Promise.all([
    productionRows("production_jobs", {
      business_group_id: a.businessGroupId,
    }),
    productionRows("inventory_locations", { company_entity_id: permitted }),
    productionRows("products", { business_group_id: a.businessGroupId }),
    productionRows("external_parties", {
      business_group_id: a.businessGroupId,
    }),
    productionRows("company_entities", { id: permitted }),
  ]);
  const stocks = await productionRows("inventory_units", {
    company_entity_id: permitted,
  });
  const operations = await productionRecentMoves(a.businessId, entity);
  const readJobs = canAccessFunction(a.role, "view_external_worker_ledger");
  return {
    jobs: jobs
      .filter((j) => readJobs && visibleProductionJob(a.userId, j) && j.workspace && j.company_entity_id === entity)
      .map((j) => j.workspace as Job)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    legacy: jobs
      .filter(
        (j) =>
          readJobs &&
          !j.workspace && visibleProductionJob(a.userId, j) &&
          (j.company_entity_id === entity ||
            (!j.company_entity_id &&
              ["owner", "admin", "manager"].includes(a.role))),
      )
      .map((j) => ({
        id: j.id,
        stage: j.stage,
        status: j.status,
        product_id: j.product_id,
      })),
    locations,
    products,
    workers: workers.filter(
      (w) =>
        readJobs &&
        workerPartyTypes.includes(w.party_type),
    ),
    stocks: stocks.map((s) => ({
      ...s,
      quantity: Number(s.quantity),
      metadata: s.metadata || {},
    })) as Stock[],
    entities,
    moves: operations,
  };
}

export async function productionHomePage(
  a: OperationalActor,
  entity: string,
  input: { filter: string; query: string; offset: number; limit: number },
  access?: ProductionAccessContext,
) {
  const context = access || await productionAccess(a, entity);
  const args = {
    p_actor: a.userId,
    p_group: a.businessGroupId,
    p_business: a.businessId,
    p_entity: entity,
    p_filter: input.filter,
    p_query: input.query,
    p_offset: input.offset,
    p_limit: input.limit,
    p_read_jobs: canAccessFunction(a.role, "view_external_worker_ledger") && !context.grants.some(g => g.company_entity_id === entity && g.permissions?.view_external_worker_ledger === false),
  };
  const local = productionLocalDB();
  const pageTask = local
    ? local.query("select production_home_page_for_actor($1,$2,$3,$4,$5,$6,$7,$8,$9) result", Object.values(args))
        .then((result) => result.rows[0].result)
    : createSupabaseAdminClient().rpc("production_home_page_for_actor", args).then(({ data, error }) => {
        if (error || !data) throw new AuthError("Production home is unavailable. Apply migration 088.", 503);
        return data;
      });
  const [page, locations, entities] = await Promise.all([
    pageTask,
    productionProjectedRows("inventory_locations", { company_entity_id: context.permittedEntities }, "id,name,company_entity_id,location_type", "name"),
    productionProjectedRows("company_entities", { id: context.permittedEntities }, "id,name,entity_type", "name"),
  ]);
  return costsFor(a.role, {
    ...page,
    permissions: productionPermissions(a,entity,context),
    jobs: [...(page.drafts || []), ...(page.jobs || [])],
    locations,
    entities,
    products: page.products || [],
    stocks: page.stocks || [],
    events: [],
    issues: [],
    receipts: [],
  });
}

/** Bounded projection: aggregates are computed in PostgreSQL, not from a partial client page. */
export async function productionWorkerPage(a: OperationalActor, entity: string,
 input: { worker: string; workType: string; filter: string; query: string; offset: number; limit: number }, access: ProductionAccessContext) {
 if (!canAccessFunction(a.role, "view_external_worker_ledger") || access.grants.some(g => g.company_entity_id === entity && g.permissions?.view_external_worker_ledger === false))
  throw new AuthError("Worker history is not permitted for your role", 403);
 if (input.worker && !UUID.test(input.worker)) throw new AuthError("Invalid worker", 400);
 const [branch] = await productionLimitedRows("company_entities", { id: entity, business_group_id: a.businessGroupId }, { columns: "id,reporting_timezone", limit: 1 });
 const timezone = branchTimezone(branch);
 const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
 const args = { p_actor: a.userId, p_group: a.businessGroupId, p_business: a.businessId, p_entity: entity, p_worker: input.worker || null, p_type: input.workType,
  p_filter: input.filter, p_query: input.query, p_offset: input.offset, p_limit: input.limit, p_today: today };
 const local = productionLocalDB();
 let page: any;
 if (local) {
  try { page = (await local.query("select production_worker_page_for_actor($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result", Object.values(args))).rows[0].result; }
  catch(e) { if((e as {code?:string}).code==="42883") return {...await productionHomePage(a,entity,input,access),directoryAvailable:false,today,timezone}; throw e; }
 } else {
  const result = await createSupabaseAdminClient().rpc("production_worker_page_for_actor", args);
  // Rolling deployment: retain the working legacy view until the operator applies 080.
  if (result.error?.code === "PGRST202" || result.error?.code === "42883")
   return { ...await productionHomePage(a, entity, input, access), directoryAvailable: false, today, timezone };
  if (result.error) throw new AuthError("Worker directory is unavailable", 503);
  page = result.data;
 }
 const [locations, entities] = await Promise.all([
  productionProjectedRows("inventory_locations", { company_entity_id: access.permittedEntities }, "id,name,company_entity_id,location_type", "name"),
  productionProjectedRows("company_entities", { id: access.permittedEntities }, "id,name,entity_type", "name"),
 ]);
 return costsFor(a.role, { ...page, jobs: [...(page.drafts || []), ...(page.jobs || [])], locations, entities, timezone, today,
  permissions: productionPermissions(a,entity,access),
  stocks: [], moves: [], receipts: [], issues: [], events: [] });
}

export async function productionJobDetail(
  a: OperationalActor,
  entity: string,
  id: string,
  access?: ProductionAccessContext,
) {
  if (!UUID.test(id)) throw new AuthError("Invalid job", 400);
  const context = access || await productionAccess(a, entity);
  if (!canAccessFunction(a.role, "view_external_worker_ledger") || context.grants.some(g => g.company_entity_id === entity && g.permissions?.view_external_worker_ledger === false))
    throw new AuthError("Job history is not permitted for your role", 403);
  const rows = await productionLimitedRows("production_jobs", {
    id, business_group_id: a.businessGroupId, company_entity_id: entity,
  }, { columns: "id,workspace,status,created_by", limit: 1 });
  if (rows[0]) assertDraftVisible(visibleProductionJob(a.userId, rows[0]));
  const job = rows[0]?.workspace as Job | undefined;
  if (!job) throw new AuthError("Job not found", 404);
  const stockIds = Array.from(new Set(job.inputs.map((line) => line.stockId).filter((id) => UUID.test(id))));
  const productIds = Array.from(new Set([
    ...job.inputs.map((line) => line.productId),
    ...job.outputs.map((line) => line.productId),
  ].filter((id) => UUID.test(id))));
  const [custody, inputStocks, products, workers, locations, entities, eventsDesc, issuesDesc, receiptsDesc] = await Promise.all([
    productionCustodyRows(context.groupEntities, id),
    stockIds.length ? productionLimitedRows("inventory_units", { id: stockIds }, { limit: Math.min(stockIds.length, 250) }) : [],
    productIds.length ? productionLimitedRows("products", { id: productIds, business_group_id: a.businessGroupId }, {
      columns: "id,title,metadata", limit: Math.min(productIds.length, 250),
    }) : [],
    job.worker ? productionLimitedRows("external_parties", { id: job.worker, business_group_id: a.businessGroupId }, {
      columns: "id,name,phone,party_type,metadata", limit: 1,
    }) : [],
    productionProjectedRows("inventory_locations", { company_entity_id: context.permittedEntities }, "id,name,company_entity_id,location_type", "name"),
    productionProjectedRows("company_entities", { id: context.permittedEntities }, "id,name,entity_type", "name"),
    productionLimitedRows("production_job_events", { production_job_id: id }, { order: "created_at", ascending: false, limit: 100 }),
    productionLimitedRows("job_issue_slips", { job_id: id }, { order: "created_at", ascending: false, limit: 100 }),
    productionLimitedRows("job_receive_records", { job_id: id }, { order: "created_at", ascending: false, limit: 100 }),
  ]);
  const stocksById = new Map<string, any>();
  [...custody, ...inputStocks].forEach((stock) => stocksById.set(stock.id, {
    ...stock, quantity: Number(stock.quantity), metadata: stock.metadata || {},
  }));
  if (Array.from(stocksById.values()).some((stock) => !context.permittedEntities.includes(stock.company_entity_id)))
    throw new AuthError("This job has goods at a location you cannot access", 403);
  return costsFor(a.role, {
    job,
    jobs: [job],
    stocks: Array.from(stocksById.values()),
    products:products.map((p:{id:string;title:string;metadata?:Record<string,unknown>})=>({...p,business_product_code:p.metadata?.business_product_code||null,piece_serial:p.metadata?.piece_serial||null})),
    workers,
    locations,
    entities,
    // How a manager split the finished cost over the pieces is typed into the finalize step, so it is in that step's history.
    events: eventsDesc.reverse().map((event) => event.event_type !== "finalize" || seesBuyingPrices(a.role) ? event
      : { ...event, event_data: { ...event.event_data, payload: { ...event.event_data?.payload, allocations: undefined } } }),
    issues: issuesDesc.reverse(),
    receipts: receiptsDesc.reverse(),
    legacy: [],
    moves: [],
  });
}

export async function productionStockSearch(
  a: OperationalActor,
  entity: string,
  input: { query: string; location?: string; product?: string; mode: string; offset: number; limit: number; currentEntityOnly?: boolean },
  access?: ProductionAccessContext,
) {
  const context = access || await productionAccess(a, entity);
  const args = {
    p_group: a.businessGroupId,
    p_entities: input.currentEntityOnly ? [context.currentEntity] : context.permittedEntities,
    p_query: input.query,
    p_location: input.location && UUID.test(input.location) ? input.location : null,
    p_product: input.product && UUID.test(input.product) ? input.product : null,
    p_mode: input.mode === "move" ? "move" : "available",
    p_offset: input.offset,
    p_limit: input.limit,
  };
  const local = productionLocalDB();
  const result = local
    ? (await local.query("select production_stock_search($1,$2,$3,$4,$5,$6,$7,$8) result", Object.values(args))).rows[0].result
    : await createSupabaseAdminClient().rpc("production_stock_search", args).then(({ data, error }) => {
        if (error || !data) throw new AuthError("Stock search is unavailable. Apply migration 036.", 503);
        return data;
      });
  const products = new Map<string, any>();
  const stocks = (result.rows || []).map((row: any) => {
    products.set(row.product.id, row.product);
    const { product: _product, ...stock } = row;
    return { ...stock, quantity: Number(stock.quantity), metadata: stock.metadata || {} };
  });
  return costsFor(a.role, { stocks, products: Array.from(products.values()), next: result.next });
}

export async function productionWorkerSearch(
  a: OperationalActor,
  entity: string,
  input: { query: string; offset: number; limit: number },
  access?: ProductionAccessContext,
) {
  if (access) assertProductionEntity(access, entity);
  else await productionAccess(a, entity);
  const local = productionLocalDB();
  const pattern = `%${input.query.toLowerCase()}%`;
  if (local) {
    const rows = (await local.query(
      "select id,name,phone,party_type,metadata from external_parties where business_group_id=$1 and party_type=any($2) and ($3='' or lower(concat_ws(' ',name,phone)) like $4) order by name,id limit $5 offset $6",
      [a.businessGroupId, workerPartyTypes, input.query, pattern, input.limit, input.offset],
    )).rows;
    return { workers: rows, next: rows.length === input.limit ? input.offset + input.limit : null };
  }
  let query: any = createSupabaseAdminClient().from("external_parties")
    .select("id,name,phone,party_type,metadata")
    .eq("business_group_id", a.businessGroupId)
    .in("party_type", workerPartyTypes);
  if (input.query) query = query.or(`name.ilike.%${input.query}%,phone.ilike.%${input.query}%`);
  const { data, error } = await query.order("name").range(input.offset, input.offset + input.limit - 1);
  if (error) throw new AuthError("Worker search is unavailable", 503);
  return { workers: data || [], next: data?.length === input.limit ? input.offset + input.limit : null };
}

export async function productionProductSearch(
  a: OperationalActor,
  entity: string,
  input: { query: string; offset: number; limit: number },
  access?: ProductionAccessContext,
) {
  if (access) assertProductionEntity(access, entity);
  else await productionAccess(a, entity);
  const args = { p_group: a.businessGroupId, p_query: input.query, p_offset: input.offset, p_limit: input.limit };
  const local = productionLocalDB();
  const result = local
    ? (await local.query("select production_product_search($1,$2,$3,$4) result", Object.values(args))).rows[0].result
    : await createSupabaseAdminClient().rpc("production_product_search", args).then(({ data, error }) => {
        if (error || !data) throw new AuthError("Product search is unavailable. Apply migration 036.", 503);
        return data;
      });
  return costsFor(a.role, { products: result.rows || [], next: result.next });
}
export async function productionOperation(
  a: OperationalActor,
  entity: string,
  id: string,
  access?: ProductionAccessContext,
) {
  const ledger = access || await productionAccess(a, entity);
  if (access) assertProductionEntity(access, entity);
  if (!UUID.test(id)) throw new AuthError("Invalid operation", 400);
  const [row] = await productionLimitedRows("operational_idempotency_keys", {
    business_id: a.businessId,
    operation: "production_workspace",
    idempotency_key: id,
  }, { limit: 1 });
  if (row && ["worker_advance", "allocate_worker_advance", "payment"].includes(row.response_snapshot?.action)) {
    if (!canAccessFunction(a.role, "view_external_worker_ledger") ||
        ledger.grants.some(g => g.company_entity_id === entity && g.permissions?.view_external_worker_ledger === false))
      throw new AuthError("Worker history is not permitted for your role", 403);
  }
  const savedJob = row?.response_snapshot?.job;
  if (savedJob && ["draft", "discarded"].includes(savedJob.status)) {
    const [job] = await productionLimitedRows("production_jobs", {
      id: savedJob.id, business_group_id: a.businessGroupId, company_entity_id: entity,
    }, { columns: "created_by", limit: 1 });
    assertDraftVisible(job?.created_by === a.userId);
  }
  if (row && row.response_snapshot?.entity !== entity)
    throw new AuthError("Operation not available here", 404);
  if (
    row?.response_snapshot?.job &&
    !canAccessFunction(a.role, "view_external_worker_ledger")
  )
    throw new AuthError("Job history is not permitted for your role", 403);
  return row?.status === "committed"
    ? {
        status: "committed",
        result: costsFor(a.role, row.response_snapshot),
        hash: row.request_hash,
      }
    : { status: "unresolved" };
}

export async function getProductionCommandContext(
  a: OperationalActor,
  entity: string,
  c: Command,
  access: ProductionAccessContext,
) {
  const currentRows = await productionLimitedRows("production_jobs", {
    id: c.id, business_group_id: a.businessGroupId, company_entity_id: entity,
  }, { columns: "id,workspace,status,created_by", limit: 1 });
  if (currentRows[0]) assertDraftVisible(visibleProductionJob(a.userId, currentRows[0]));
  const current = (currentRows[0]?.workspace || null) as Job | null;
  const document = c.document || current;
  const payloadLines = Array.isArray(c.payload?.lines) ? c.payload.lines : [];
  const stockIds = Array.from(new Set([
    ...(document?.inputs || []).map((line) => line.stockId),
    ...payloadLines.map((line: any) => line.stockId),
    String(c.payload?.stockId || ""),
  ].filter((id) => UUID.test(id))));
  const [custody, selectedStocks, locations, parentRows] = await Promise.all([
    current ? productionCustodyRows(access.groupEntities, current.id) : [],
    stockIds.length ? productionLimitedRows("inventory_units", {
      id: stockIds, company_entity_id: access.groupEntities,
    }, { limit: Math.min(stockIds.length, 250) }) : [],
    productionProjectedRows("inventory_locations", { company_entity_id: access.permittedEntities }, "id,company_entity_id"),
    c.document?.parentId ? productionLimitedRows("production_jobs", {
      id: c.document.parentId,
      business_group_id: a.businessGroupId,
      company_entity_id: entity,
    }, { columns: "id,status,created_by", limit: 1 }) : [],
  ]);
  if (custody.some((stock) =>
    Number(stock.quantity) > 0 && !access.permittedEntities.includes(stock.company_entity_id)
  )) throw new AuthError("This job has goods at a location you cannot access", 403);
  const stocks = new Map<string, any>();
  [...custody, ...selectedStocks].forEach((stock) => stocks.set(stock.id, {
    ...stock, quantity: Number(stock.quantity), metadata: stock.metadata || {},
  }));
  const productIds = Array.from(new Set([
    ...(document?.inputs || []).map((line) => line.productId),
    ...(document?.outputs || []).map((line) => line.productId),
    ...(Array.isArray(c.payload?.outputs)?c.payload.outputs:[]).map((line:{productId?:string})=>String(line.productId||'')),
    ...Array.from(stocks.values()).map((stock) => stock.product_id),
  ].filter((id) => UUID.test(id))));
  const workerIds = Array.from(new Set([
    document?.worker,
    String(c.payload?.worker || ""),
  ].filter((id) => UUID.test(String(id))) as string[]));
  const [products, workers] = await Promise.all([
    productIds.length ? productionLimitedRows("products", {
      id: productIds, business_group_id: a.businessGroupId,
    }, { columns: "id,title,metadata", limit: Math.min(productIds.length, 250) }) : [],
    workerIds.length ? productionLimitedRows("external_parties", {
      id: workerIds, business_group_id: a.businessGroupId,
    }, { columns: "id,party_type,metadata", limit: Math.min(workerIds.length, 250) }) : [],
  ]);
  return {
    current,
    parentAuthorised: !c.document?.parentId || parentRows.some(row => visibleProductionJob(a.userId, row)),
    stocks: Array.from(stocks.values()) as Stock[],
    products:products.map((p:{id:string;title:string;metadata?:Record<string,unknown>})=>({...p,business_product_code:typeof p.metadata?.business_product_code==='string'?p.metadata.business_product_code:undefined,piece_serial:typeof p.metadata?.piece_serial==='string'?p.metadata.piece_serial:null})),
    locations,
    workers,
  };
}

export async function productionCommand(
  a: OperationalActor,
  entity: string,
  c: Command,
  prepareOnly=false,
) {
  const access = await productionAccess(a, entity, c.action);
  if (
    !UUID.test(c.id) ||
    !UUID.test(c.operationId) ||
    !Number.isInteger(c.revision) ||
    c.revision < 0
  )
    throw new AuthError("Invalid operation identity", 400);
  const hash = hashPayload({ entity, command: c });
  const existing = await productionOperation(a, entity, c.operationId, access);
  if (existing.status === "committed") {
    if (existing.hash !== hash)
      throw new AuthError(
        "Operation identity reused with different inputs",
        409,
      );
    return existing.result;
  }
  if (c.action === "worker_advance") {
    const { amount, method, date, reference = "" } = c.payload;
    if (!["owner", "admin"].includes(a.role)) throw new AuthError("Worker advances require payment permission", 403);
    if (c.revision !== 0 || !validWorkerAmount(amount) || !["Cash","UPI","Bank transfer","Cheque"].includes(method) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(String(date)) || typeof reference !== "string" || reference.length > 160)
      throw new AuthError("Review the advance amount, payment date, method and reference", 400);
    const args = { p_business: a.businessId, p_group: a.businessGroupId, p_actor: a.userId, p_entity: entity,
      p_worker: c.id, p_operation: c.operationId, p_hash: hash, p_amount: Number(amount), p_date: date, p_method: method, p_reference: reference.trim() };
    const local = productionLocalDB();
    try {
      if (local) return (await local.query("select production_record_worker_advance($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result", Object.values(args))).rows[0].result;
      const { data, error } = await createSupabaseAdminClient().rpc("production_record_worker_advance", args);
      if (error) throw error;
      return data;
    } catch (reason) {
      const error = reason as {code?: string; message?: string};
      throw new AuthError(error.message || "Worker advance could not be confirmed", ["P0001","40001", "PT409","22008","22007"].includes(error.code || "") ? 409 : 503);
    }
  }
  if (c.action === "update_worker") {
    const { name, phone, workTypes, expectedUpdatedAt, archived } = c.payload;
    if (typeof name !== "string" || name.trim().length < 2 || name.length > 120 || typeof phone !== "string" || !/^[+\d ()-]{7,24}$/.test(phone) || phone.replace(/\D/g, "").length < 7 || !Array.isArray(workTypes) || workTypes.length < 1 || workTypes.length > 12 || workTypes.some(v => typeof v !== "string" || v.trim().length < 2 || v.length > 120) || !expectedUpdatedAt)
      throw new AuthError("Review worker name, phone and work types", 400);
    const args = { p_business: a.businessId, p_group: a.businessGroupId, p_entity: entity, p_id: c.id, p_operation: c.operationId, p_hash: hash,
      p_expected: expectedUpdatedAt, p_patch: { name: name.trim(), phone: phone.trim(), workTypes: [...new Set(workTypes.map((v: string)=>v.trim()))], archived: archived === true } };
    const local = productionLocalDB();
    try {
      if (local) return (await local.query("select production_update_worker($1,$2,$3,$4,$5,$6,$7,$8) result", Object.values(args))).rows[0].result;
      const { data, error } = await createSupabaseAdminClient().rpc("production_update_worker", args);
      if (error) throw error;
      return data;
    } catch (e) { const error=e as {code?:string;message?:string}; throw new AuthError(error.message || "Worker update could not be confirmed", ["P0001","40001", "PT409"].includes(error.code || "") ? 409 : 503); }
  }
  if (c.action === "assign") {
    const line = String(c.payload.line || ""), worker = String(c.payload.worker || "");
    if (!UUID.test(line) || !UUID.test(worker)) throw new AuthError("Choose a request and worker", 400);
    const args = { p_business: a.businessId, p_group: a.businessGroupId, p_actor: a.userId, p_entity: entity, p_id: c.id,
      p_operation: c.operationId, p_hash: hash, p_line: line, p_worker: worker, p_document: blankJob(c.id, entity, new Date().toISOString()) };
    const local = productionLocalDB();
    try {
      if (local) return (await local.query("select production_assign_sales($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result", Object.values(args))).rows[0].result;
      const { data, error } = await createSupabaseAdminClient().rpc("production_assign_sales", args);
      if (error) throw error;
      return data;
    } catch (e) { const error = e as { code?: string; message?: string }; throw new AuthError(error.message || "Assignment could not be confirmed", ["P0001", "40001", "PT409", "23503"].includes(error.code || "") ? 409 : 503); }
  }
  const commandContext = await getProductionCommandContext(a, entity, c, access),
    current = commandContext.current;
  if((c.document||current)?.orderGroups?.length||c.action==='move'){
    const localLocations=new Set(commandContext.locations.filter(l=>l.company_entity_id===entity).map(l=>l.id));
    const selected=[c.document?.source,current?.source,c.payload?.location,c.payload?.from,c.payload?.to].filter(Boolean);
    if(selected.some(id=>!localLocations.has(id)))throw new AuthError('Choose an internal location in the current store',403);
    if(commandContext.stocks.some(s=>s.quantity>0&&s.company_entity_id!==entity))throw new AuthError('Selected stock is outside the current store',403);
  }
  if (
    !current &&
    c.action !== "save" &&
    c.action !== "move" &&
    c.action !== "worker"
  )
    throw new AuthError("Job not found", 404);
  if (c.document?.entity && c.document.entity !== entity)
    throw new AuthError("Draft branch changed", 403);
  if (
    c.document?.parentId &&
    !commandContext.parentAuthorised
  )
    throw new AuthError("Original job is not authorised in this branch", 403);
  if (
    c.document &&
    (c.document.salesLineId !== current?.salesLineId ||
      c.document.salesVisitId !== current?.salesVisitId ||
      c.document.alterationId !== current?.alterationId)
  )
    throw new AuthError(
      "Sales allocation links can only be created by the confirmed sale and cannot be replaced in a draft.",
      409,
    );
  // Read the whole job's custody before computing completion; missing location access is not zero held stock.
  if (current?.salesLineId) {
    if (c.action === "discard")
      throw new AuthError(
        "Cancel the linked Sales commitment through an authorised amendment; its retained stock must not be abandoned.",
        409,
      );
    if (
      c.document &&
      (c.document.mode !== "same" ||
        c.document.inputs.some(
          (input) =>
            !current.inputs.some(
              (original) =>
                original.stockId === input.stockId &&
                original.quantity === input.quantity,
            ),
        ) ||
        c.document.inputs.length !== current.inputs.length)
    )
      throw new AuthError(
        "Sales work must preserve its original allocated items and quantities.",
        409,
      );
  }
  const identityScope={business:a.businessId,group:a.businessGroupId,entity};
  let identityReview:ReturnType<typeof verifyOutputIdentityReview>|null=null;
  try{identityReview=c.payload?.identityReview===undefined?null:verifyOutputIdentityReview(identityScope,c);}catch(error){throw new AuthError(error instanceof Error?error.message:'Review output identities before confirming',409);}
  if(identityReview&&current?.receiptWorkflowVersion!==2)throw new AuthError('Reviewed output identities require an incremental Job Issue',409);
  const names = ["write_off_material", "quote_rate"].includes(c.action) || Boolean(c.document?.quote) || c.payload?.quote !== undefined ||
    (c.action === "receive" && Array.isArray(c.payload?.materials) && c.payload.materials.some((line: any) => Number(line?.lost) > 0));
  const actorName = names ? await productionActorName(a) : undefined;
  let effect;
  try {
    effect = applyProduction(
      current,
      c,
      {
        now: new Date().toISOString(),
        actor: a.userId,
        ...(actorName ? { actorName } : {}),
        role: a.role,
        stocks: commandContext.stocks,
        products: commandContext.products,
        locations: commandContext.locations.map((l: any) => l.id),
        locationEntities: Object.fromEntries(
          commandContext.locations.map((l: any) => [l.id, l.company_entity_id]),
        ),
        workers: commandContext.workers.filter((w: any) => w.metadata?.archived !== true && w.metadata?.status !== "archived").map((w: any) => w.id),
        ...(identityReview?{outputIdentity:(output:string,location:string,piece:number)=>{
          const identity=identityReview.outputs.find(row=>row.outputId===output)?.pieces.filter(row=>row.location===location)[piece];
          if(!identity)throw Error('Reviewed output identity is missing. Review before confirming.');
          return identity;
        }}:{}),
      },
      randomUUID,
    );
  } catch (e) {
    throw new AuthError(
      e instanceof Error ? e.message : "Invalid production action",
      409,
    );
  }
  if(identityReview)effect.outputIdentityReview=identityReview;
  for (const destination of Array.from(
    new Set(effect.stocks.map((s) => s.after.company_entity_id)),
  ))
    assertProductionEntity(access, destination, c.action);
  if (effect.job) {
    if (
      !Array.isArray(effect.job.references) ||
      effect.job.references.length > 30
    )
      throw new AuthError("Use at most 30 private references", 400);
    for (const url of effect.job.references) {
      const match =
        /^\/api\/(?:production|sales)\/media\?id=([0-9a-f-]{36})$/i.exec(url);
      if (!match || !UUID.test(match[1]))
        throw new AuthError(
          "Reference must be an authorised private Production upload",
          400,
        );
      const [asset] = await productionRows("media_assets", {
        id: match[1],
        business_group_id: a.businessGroupId,
      });
      if (!asset || asset.purpose !== "job_issue")
        throw new AuthError("Reference not found", 404);
      if (
        url.startsWith("/api/sales/") &&
        asset.metadata.salesVisit !== effect.job.salesVisitId
      )
        throw new AuthError("Reference belongs to another sale", 403);
      assertProductionEntity(access, asset.metadata.entity);
    }
  }
  const args = {
    p_business: a.businessId,
    p_group: a.businessGroupId,
    p_actor: a.userId,
    p_entity: entity,
    p_id: c.id,
    p_revision: c.revision,
    p_operation: c.operationId,
    p_hash: hash,
    p_effect: effect,
  };
  const local = productionLocalDB();
  const photos=[...(effect.products||[]).map(product=>product.photo),...(c.action==='receive'&&Array.isArray(c.payload.outputs)?c.payload.outputs:[]).map((output:{photo?:unknown})=>output?.photo)];
  for(const photo of new Set(photos.filter(Boolean).map(String))){
    const id=/^\/api\/production\/media\?id=([0-9a-f-]{36})$/i.exec(photo)?.[1];
    if(!id)throw new AuthError('Use a private photo uploaded for this Job Issue',400);
    const [asset]=await productionLimitedRows('media_assets',{id,business_group_id:a.businessGroupId},{limit:1});
    if(!asset||asset.metadata?.entity!==entity||asset.metadata?.job!==c.id||asset.purpose!=='job_issue')throw new AuthError('Received item photo is outside this job',403);
  }
  let committed: any;
  if (effect.job?.receiptWorkflowVersion === 2) {
    const version = local
      ? await local.query('select production_incremental_receive_version() version').then(result => result.rows[0].version).catch(() => null)
      : await createSupabaseAdminClient().rpc('production_incremental_receive_version').then(({ data, error }) => error ? null : data);
    if (version !== 2) throw new AuthError('Incremental Job Receive requires the approved receipt database update. Your entries remain on this device.', 503);
  }
  if(identityReview){
    const version=local?await local.query('select production_reviewed_outputs_version() version').then(r=>r.rows[0].version).catch(()=>null):await createSupabaseAdminClient().rpc('production_reviewed_outputs_version').then(({data,error})=>error?null:data);
    if(version!==1)throw new AuthError('Reviewed output identities require the approved database update. Your entries remain on this device.',503);
  }
  // Asked rates and recorded losses are new fields on an issued job, which the database otherwise keeps locked.
  if (names || (current?.quote && current.status !== "draft")) {
    const version = local
      ? await local.query('select production_rate_and_loss_version() version').then(result => result.rows[0].version).catch(() => null)
      : await createSupabaseAdminClient().rpc('production_rate_and_loss_version').then(({ data, error }) => error ? null : data);
    if (version !== 1) throw new AuthError('Rates and lost material need the approved database update. Nothing was changed.', 503);
  }
  // Internal batch preparation performs ALL existing validation but no mutation.
  if(prepareOnly)return {args};
  try {
    if(effect.job?.receiptMode==='grouped'){
      const version=local?(await local.query('select production_grouped_receive_version() version')).rows[0].version:await createSupabaseAdminClient().rpc('production_grouped_receive_version').then(({data,error})=>error?null:data);
      if(version!==1)throw new Error('Grouped Job Receive requires database migration 086. Your entries remain on this device.');
    }
    if (c.action === "finalize") {
      const version = local ? (await local.query("select production_finalization_version() version")).rows[0].version
        : await createSupabaseAdminClient().rpc("production_finalization_version").then(({ data, error }) => error ? null : data);
      if (version !== 1) throw new Error("Finalization requires database migration 066. Received stock remains unavailable.");
    }
    const workerAccount = c.action === "allocate_worker_advance" || (c.action === "payment" && Boolean(current?.advanceApplied));
    const commit = workerAccount ? "commit_production_worker_account" : "commit_production_workspace";
    if (local) {
      committed = (
        await local.query(
          `select ${commit}($1,$2,$3,$4,$5,$6,$7,$8,$9) result`,
          Object.values(args).map((v) =>
            v && typeof v === "object" ? JSON.stringify(v) : v,
          ),
        )
      ).rows[0].result;
      // A concurrent replay may have generated different provisional IDs. Only
      // the database's committed snapshot is authoritative for either caller.
    } else {
      const { data: result, error } = await createSupabaseAdminClient().rpc(
        commit,
        args,
      );
      if (error) throw error;
      committed = result;
    }
  } catch (e) {
    const err = e as { code?: string; message?: string };
    if (err.message === "private_draft") throw new AuthError("Record not found in this account.", 404);
    throw new AuthError(
      isConflictCode(err.code)
        ? "Job or stock changed. Your entries are retained; reload and check quantities."
        : err.message || "Could not commit Production event",
      isConflictCode(err.code) || (err.code === "P0001" && c.action === "allocate_worker_advance") ? 409 : 503,
    );
  }
  await notifyCommunications(a, c, committed);
  return costsFor(a.role, committed);
}

/** No mutation: future identities become physical stock only at confirmed CAS. */
export async function productionPrepareReceive(a:OperationalActor,entity:string,operation:string,commands:Command[]){
  await productionAccess(a,entity,'receive');
  if(!UUID.test(operation)||!Array.isArray(commands)||!commands.length||commands.length>20||new Set(commands.map(c=>c?.id)).size!==commands.length||new Set(commands.map(c=>c?.operationId)).size!==commands.length||commands.some(c=>!c||c.action!=='receive'||c.operationId===operation))throw new AuthError('Choose up to20 distinct Job Issues',400);
  const prepared:Command[]=[];
  let pieces=0;
  for(const command of commands){
    if(command.payload?.identityReview!==undefined)throw new AuthError('Start a new explicit review rather than replacing a retained confirmation',409);
    const checked=await productionCommand(a,entity,command,true);
    if(!checked.args||checked.args.p_effect.job?.receiptWorkflowVersion!==2)throw new AuthError('Review an active incremental Job Issue',409);
    const review=reviewedOutputIdentities({business:a.businessId,group:a.businessGroupId,entity},command);
    pieces+=review.outputs.reduce((n,row)=>n+row.pieces.length,0);
    if(pieces>5000)throw new AuthError('Review at most5,000 output pieces in one batch',400);
    const next={...command,payload:{...command.payload,identityReview:review}};
    await productionCommand(a,entity,next,true);
    prepared.push(next);
  }
  return {version:1,entity,operation,commands:prepared};
}

export async function productionReceiveBatch(
  a: OperationalActor,
  entity: string,
  operation: string,
  commands: Command[],
) {
  await productionAccess(a, entity, "receive");
  if (
    !Array.isArray(commands) ||
    commands.some(
      (c) =>
        !c ||
        typeof c !== "object" ||
        typeof c.id !== "string" ||
        typeof c.operationId !== "string",
    )
  )
    throw new AuthError("Invalid Job Issue selection", 400);
  if (
    !UUID.test(operation) ||
    !Array.isArray(commands) ||
    !commands.length ||
    commands.length > 20 ||
    new Set(commands.map((c) => c.id)).size !== commands.length ||
    new Set(commands.map((c) => c.operationId)).size !== commands.length ||
    commands.some((c) => c.action !== "receive" || c.operationId === operation)
  )
    throw new AuthError("Choose up to 20 distinct Job Issues", 400);
  const hash = hashPayload({ entity, operation, commands });
  const [existing] = await productionLimitedRows(
    "operational_idempotency_keys",
    {
      business_id: a.businessId,
      operation: "production_receive_batch",
      idempotency_key: operation,
    },
    { limit: 1 },
  );
  if (existing?.status === "committed") {
    if (existing.response_snapshot?.entity !== entity)
      throw new AuthError("Receipt not available here", 404);
    if (existing.request_hash !== hash)
      throw new AuthError("Original receipt request changed", 409);
    return existing.response_snapshot;
  }
  const prepared = [];
  for (const command of [...commands].sort((x, y) =>
    x.id.localeCompare(y.id),
  )) {
    const result = await productionCommand(a, entity, command, true);
    if (!result.args)
      throw new AuthError(
        "This issue receipt is already recorded. Reload the original result.",
        409,
      );
    prepared.push(result.args);
  }
  const args = {
    p_business: a.businessId,
    p_group: a.businessGroupId,
    p_actor: a.userId,
    p_entity: entity,
    p_operation: operation,
    p_hash: hash,
    p_entries: prepared.map((p) => ({
      id: p.p_id,
      revision: p.p_revision,
      operation: p.p_operation,
      hash: p.p_hash,
      effect: p.p_effect,
    })),
  };
  let result: any;
  try {
    const local = productionLocalDB();
    if (local)
      result = (
        await local.query(
          "select commit_production_receive_batch($1,$2,$3,$4,$5,$6,$7) result",
          Object.values(args).map((v) =>
            v && typeof v === "object" ? JSON.stringify(v) : v,
          ),
        )
      ).rows[0].result;
    else {
      const response = await createSupabaseAdminClient().rpc(
        "commit_production_receive_batch",
        args,
      );
      if (response.error) throw response.error;
      result = response.data;
    }
  } catch (e) {
    const error = e as { code?: string; message?: string };
    const rejected = new AuthError(
      isConflictCode(error.code)
        ? "An issue or its stock changed. Reload and review each source."
        : error.code === "42883" || error.code === "PGRST202"
          ? "Multiple-issue receiving requires database update 104. Your draft is retained."
          : error.message ||
            "Receipt outcome unconfirmed. Retry the original request.",
      isConflictCode(error.code) ? 409 : 503,
    );
    if (
      isConflictCode(error.code) &&
      [
        "job_revision_conflict",
        "stock_revision_conflict",
        "job_missing",
        "planned_output_already_received",
        "planned_item_requires_revision_review",
      ].includes(error.message || "")
    )
      Object.assign(rejected, { outcome: "not_applied" });
    throw rejected;
  }
  for (const receipt of result.results || []) {
    const command = commands.find((c) => c.id === receipt.job?.id);
    if (command) await notifyCommunications(a, command, receipt);
  }
  return result;
}

/**
 * Hands a committed issue/receipt to Communications (WhatsApp). Never affects
 * the Production result: failures are logged and the Communications sweep
 * re-projects the event from production_job_events later.
 */
async function notifyCommunications(a: OperationalActor, c: Command, committed: any) {
  if ((c.action !== "issue" && c.action !== "receive") || !committed?.job) return;
  try {
    const { onProductionCommitted } = await import("@/lib/communications/hooks");
    await onProductionCommitted({
      group: a.businessGroupId,
      eventId: c.operationId,
      action: c.action,
      job: committed.job,
      payload: c.payload || {},
      at: committed.recordedAt || new Date().toISOString(),
    });
  } catch (e) {
    console.error("[production] communications hand-off deferred to sweep", {
      operation: c.operationId,
      error: e instanceof Error ? e.message : "unknown",
    });
  }
}
