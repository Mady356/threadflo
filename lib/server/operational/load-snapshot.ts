import {loadBusinessPeople} from './people';
import { noteDatabaseQuery, perfSpan } from "@/lib/server/performance";
import { paged, rowsForParents, type PagedRow, type QueryError } from "@/lib/server/operational/paged-read";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { scopeOperationalRows, type SnapshotRow } from "@/lib/server/operational/snapshot";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { mapOperationalQueryToLocalData } from "@/lib/operational/map-query";
import { allowedEntities } from "@/lib/server/sales-workspace";
import { visibleProductionJob } from "@/lib/server/store-record-visibility";
import { canAccessFunction } from "@/lib/function-access";
import { shopRecordsFor } from "@/lib/buying-prices";

/** The canonical snapshot could not be read; callers answer with a generic 500. */
export class SnapshotUnavailable extends Error {}

const PARENT_LIMITS = {
  products: 5000,
  units: 10000,
  movements: 5000,
  purchases: 2000,
  sales: 2000,
  jobs: 2000,
  locations: 500,
  parties: 2000,
  companyEntities: 200,
  accounting: 5000,
  media: 2000,
} as const;

const CHILD_LIMIT = 10000;

function missingRelation(error: QueryError) {
  const message = error?.message || "";
  return error?.code === "42P01" || error?.code === "PGRST205" || /does not exist|schema cache/i.test(message);
}

/**
 * Canonical operational snapshot for the actor's business, exactly as
 * /api/operational/query returns it. Child rows are loaded only for parents
 * that belong to that business.
 */
export type SnapshotPart = "jobs" | "movements" | "accounting";
const skipped = async () => ({ data: [] as PagedRow[], error: null as QueryError, total: 0, truncated: false });

/**
 * A bounded slice of the business instead of the whole of it: named records,
 * named products and one supplier's products, with exactly the child rows,
 * stock rows, movements and accounting rows that belong to them. The same
 * visibility rules apply as for the full snapshot. Used where a screen needs a
 * record or a supplier that is outside the device's working set.
 */
export type SnapshotScope = {
  purchases?: string[];
  sales?: string[];
  jobs?: string[];
  products?: string[];
  /** Every product supplied by this party (direct supplier link). */
  supplier?: string;
  /** Stock movements by id (godown transfers are records of their own). */
  movements?: string[];
  /** Read purchases from this supplier as well (for Item Master derivation). */
  supplierPurchases?: boolean;
};
const SCOPE_LIMITS = { records: 500, products: 20000, units: 200000, related: 20000 } as const;

/**
 * Full mode keeps a working set: every parent read is ordered newest first,
 * so when a business is larger than a limit the device holds its most recent
 * records (deterministically), and `limitsHit` names what was left out.
 * Screens that must see everything read it from the server instead.
 */
async function parentRows(actor: OperationalActor, admin: ReturnType<typeof createSupabaseAdminClient>, skip: Set<SnapshotPart>, scope?: SnapshotScope) {
  const bg = actor.businessGroupId;
  const whole = (table: string, limit: number, newest = false) =>
    paged(`db_${table}`, (from, to, count) => {
      const query = admin.from(table).select("*", count ? { count: "exact" } : undefined).eq("business_group_id", bg);
      return (newest ? query.order("created_at", { ascending: false }) : query).order("id").range(from, to);
    }, limit);
  if (!scope) {
    return Promise.all([
      whole("products", PARENT_LIMITS.products, true),
      skip.has("movements") ? skipped() : whole("inventory_movements", PARENT_LIMITS.movements, true),
      whole("purchase_entries", PARENT_LIMITS.purchases, true),
      whole("sale_entries", PARENT_LIMITS.sales, true),
      skip.has("jobs") ? skipped() : whole("production_jobs", PARENT_LIMITS.jobs, true),
      whole("inventory_locations", PARENT_LIMITS.locations),
      whole("external_parties", PARENT_LIMITS.parties),
      whole("company_entities", PARENT_LIMITS.companyEntities),
      skip.has("accounting") ? skipped() : whole("accounting_transactions", PARENT_LIMITS.accounting, true),
      whole("media_assets", PARENT_LIMITS.media),
    ]);
  }
  const ours = (query: any) => query.eq("business_group_id", bg);
  const byId = async (table: string, ids: string[] | undefined, limit: number) => {
    const res = await rowsForParents(admin, table, "id", ids || [], limit, ours);
    return { data: res.data, error: null as QueryError, total: res.data.length, truncated: res.truncated };
  };
  const supplier = scope.supplier || "";
  const [purchases, sales, jobs, supplierProducts, supplierPurchases] = await Promise.all([
    byId("purchase_entries", scope.purchases, SCOPE_LIMITS.records),
    byId("sale_entries", scope.sales, SCOPE_LIMITS.records),
    skip.has("jobs") ? skipped() : byId("production_jobs", scope.jobs, SCOPE_LIMITS.records),
    supplier
      ? paged("db_products", (from, to, count) => admin.from("products").select("*", count ? { count: "exact" } : undefined).eq("business_group_id", bg).eq("supplier_id", supplier).order("created_at", { ascending: false }).order("id").range(from, to), SCOPE_LIMITS.products)
      : skipped(),
    supplier && scope.supplierPurchases
      ? paged("db_purchase_entries", (from, to, count) => admin.from("purchase_entries").select("*", count ? { count: "exact" } : undefined).eq("business_group_id", bg).eq("supplier_id", supplier).order("created_at", { ascending: false }).order("id").range(from, to), SCOPE_LIMITS.records * 20)
      : skipped(),
  ]);
  const allPurchases = { ...purchases, data: [...purchases.data, ...supplierPurchases.data.filter((row) => !purchases.data.some((p) => p.id === row.id))], truncated: purchases.truncated || supplierPurchases.truncated };
  // Products the named records refer to, read after their lines are known.
  const [purchaseLines, saleLines] = await Promise.all([
    rowsForParents(admin, "purchase_line_items", "purchase_entry_id", allPurchases.data.map((r) => String(r.id)), CHILD_LIMIT),
    rowsForParents(admin, "sale_line_items", "sale_entry_id", sales.data.map((r) => String(r.id)), CHILD_LIMIT),
  ]);
  const referenced = [
    ...(scope.products || []),
    ...purchaseLines.data.map((l) => l.product_id),
    ...saleLines.data.map((l) => l.product_id),
    ...jobs.data.map((j) => j.product_id),
  ].filter(Boolean).map(String).filter((id) => !supplierProducts.data.some((p) => p.id === id));
  const named = await byId("products", referenced, SCOPE_LIMITS.products);
  const products = { ...named, data: [...supplierProducts.data, ...named.data], truncated: named.truncated || supplierProducts.truncated };
  const recordIds = [...allPurchases.data, ...sales.data, ...jobs.data].map((r) => String(r.id));
  const related = async (table: string, part: SnapshotPart) => {
    if (skip.has(part)) return skipped();
    const res = await rowsForParents(admin, table, "related_entity_id", recordIds, SCOPE_LIMITS.related, ours);
    return { data: res.data, error: null as QueryError, total: res.data.length, truncated: res.truncated };
  };
  const [relatedMovements, namedMovements, accounting, locations, parties, companyEntities, media] = await Promise.all([
    related("inventory_movements", "movements"),
    byId("inventory_movements", scope.movements, SCOPE_LIMITS.records),
    related("accounting_transactions", "accounting"),
    whole("inventory_locations", PARENT_LIMITS.locations),
    whole("external_parties", PARENT_LIMITS.parties),
    whole("company_entities", PARENT_LIMITS.companyEntities),
    whole("media_assets", PARENT_LIMITS.media),
  ]);
  const movements = { ...relatedMovements, data: [...namedMovements.data, ...relatedMovements.data.filter((m) => !namedMovements.data.some((n) => n.id === m.id))] };
  return [products, movements, allPurchases, sales, jobs, locations, parties, companyEntities, accounting, media] as const;
}

/**
 * `skip` leaves out parents a server-side caller does not read (Purchase source
 * reads products, stock, purchases, sales lines, parties and media). Skipped
 * parts come back empty; the client snapshot route never skips.
 * `scope` reads a bounded slice instead of the whole business (see SnapshotScope).
 */
export async function loadOperationalSnapshot(actor: OperationalActor, options: { skip?: SnapshotPart[]; scope?: SnapshotScope } = {}) {
  const skip = new Set(options.skip || []);
  const scope = options.scope;
  const admin = createSupabaseAdminClient();
  const bg = actor.businessGroupId;
  const peopleTask = loadBusinessPeople(admin,actor);

  // Group metadata is independent of operational parent queries.
  const groupTask=perfSpan('db_group',()=>{ noteDatabaseQuery(); return admin.from("business_groups").select("id, name, is_demo").eq("id",bg).maybeSingle(); });

  let parents: Awaited<ReturnType<typeof parentRows>>;
  try {
    parents = await parentRows(actor, admin, skip, scope);
  } catch {
    throw new SnapshotUnavailable("parents");
  }
  const [products, movements, purchases, sales, jobs, locations, parties, companyEntities, accounting, media] = parents;
  const businessPeople = await peopleTask;

  const groupRow=await groupTask;
  const unitRows = products.error ? { data: [] as SnapshotRow[], truncated: false } : await rowsForParents(admin, "inventory_units", "product_id", (products.data || []).map((row) => String(row.id)), scope ? SCOPE_LIMITS.units : PARENT_LIMITS.units).catch(() => { throw new SnapshotUnavailable("parents"); });
  const units = { data: unitRows.data, error: null as QueryError };
  if(groupRow.error)throw new SnapshotUnavailable("group");
  const parentErrors = [products, units, movements, purchases, sales, jobs, locations, parties, companyEntities, accounting, media]
    .map((result) => result.error?.message)
    .filter(Boolean);
  if (parentErrors.length) throw new SnapshotUnavailable("parents");

  purchases.data=(purchases.data||[]).filter(row=>!['draft','pending_review'].includes(row.status)||row.created_by===actor.userId);
  sales.data=(sales.data||[]).filter(row=>row.status!=='draft'||row.created_by===actor.userId);
  const purchaseIds = (purchases.data || []).map((row) => String(row.id));
  // New Production JSON holds private agreement/reference data. The legacy
  // snapshot must not bypass the workspace's branch and ledger permissions.
  const [permitted, ledgerGrants] = await Promise.all([
    allowedEntities(actor),
    admin.from("entity_access").select("company_entity_id,permissions").eq("user_id",actor.userId),
  ]);
  if (ledgerGrants.error) throw new SnapshotUnavailable("worker ledger permissions");
  const readProduction = canAccessFunction(actor.role,"view_external_worker_ledger");
  const ledgerEntities = permitted.filter((id: string) => !ledgerGrants.data?.some(g => g.company_entity_id === id &&
    (g.permissions?.view === false || g.permissions?.view_external_worker_ledger === false)));
  jobs.data=(jobs.data||[]).filter(row=>visibleProductionJob(actor.userId,row)&&(!row.workspace||(readProduction&&ledgerEntities.includes(row.company_entity_id))));
  // Production V2 reads its committed job state from its own bounded routes; no
  // client store reader uses it. It was about two thirds of the snapshot's bytes.
  jobs.data=jobs.data.map(row=>{const slim={...row};delete slim.workspace;delete slim.workspace_search;return slim;});
  const visibleJobs=new Set((jobs.data||[]).map(row=>row.id));
  media.data=(media.data||[]).filter(row=>!row.metadata?.salesVisit&&
    (!row.metadata?.job||(readProduction&&ledgerEntities.includes(row.metadata.entity)&&visibleJobs.has(row.metadata.job))));
  accounting.data=(accounting.data||[]).filter(row=>!['production_job','production_worker_advance'].includes(row.related_entity_type)||(readProduction&&ledgerEntities.includes(row.company_entity_id)));
  const saleIds = (sales.data || []).map((row) => String(row.id));
  const jobIds = (jobs.data || []).map((row) => String(row.id));

  const [purchaseLines, saleLines, jobIssueSlips, jobReceiveRecords, purchaseReturns, salesReturns] = await Promise.all([
    rowsForParents(admin, "purchase_line_items", "purchase_entry_id", purchaseIds, CHILD_LIMIT),
    rowsForParents(admin, "sale_line_items", "sale_entry_id", saleIds, CHILD_LIMIT),
    rowsForParents(admin, "job_issue_slips", "job_id", jobIds, 2000),
    rowsForParents(admin, "job_receive_records", "job_id", jobIds, 2000),
    rowsForParents(admin, "purchase_returns", "purchase_entry_id", purchaseIds, 2000),
    rowsForParents(admin, "sales_returns", "sale_id", saleIds, 2000).catch((error: Error) => {
      if (missingRelation({ message: error.message })) return { data: [] as SnapshotRow[], truncated: false };
      throw error;
    }),
  ]);

  const scoped = scopeOperationalRows({
    purchaseIds: new Set(purchaseIds),
    saleIds: new Set(saleIds),
    jobIds: new Set(jobIds),
    purchaseLines: purchaseLines.data,
    saleLines: saleLines.data,
    jobIssueSlips: jobIssueSlips.data,
    jobReceiveRecords: jobReceiveRecords.data,
    purchaseReturns: purchaseReturns.data,
  });

  // Exact counts, not "a page came back full": a business with exactly the
  // limit is complete, and one row over it is reported.
  const truncation: Array<[string, boolean]> = [
    ["products", products.truncated],
    ["inventoryUnits", unitRows.truncated],
    ["movements", movements.truncated],
    ["purchases", purchases.truncated],
    ["sales", sales.truncated],
    ["jobs", jobs.truncated],
    ["accounting", accounting.truncated],
    ["media", media.truncated],
    ["parties", parties.truncated],
    ["locations", locations.truncated],
    ["purchaseLines", purchaseLines.truncated],
    ["saleLines", saleLines.truncated],
    ["jobIssueSlips", jobIssueSlips.truncated],
    ["jobReceiveRecords", jobReceiveRecords.truncated],
    ["purchaseReturns", purchaseReturns.truncated],
    ["salesReturns", salesReturns.truncated],
  ];
  const hit = truncation.filter(([, cut]) => cut).map(([name]) => name);

  const rawData = {
    products: products.data || [],
    inventoryUnits: (units.data || []).map((row) => {
      const { products: _p, ...unit } = row as Record<string, unknown>;
      return unit;
    }),
    movements: movements.data || [],
    purchases: purchases.data || [],
    purchaseLines: scoped.purchaseLines,
    saleEntries: sales.data || [],
    saleLines: scoped.saleLines,
    jobs: jobs.data || [],
    jobIssueSlips: scoped.jobIssueSlips,
    jobReceiveRecords: scoped.jobReceiveRecords,
    purchaseReturns: scoped.purchaseReturns,
    locations: locations.data || [],
    parties: parties.data || [],
    companyEntities: companyEntities.data || [],
    accounting: accounting.data || [],
    media: media.data || [],
    salesReturns: salesReturns.data,
  };

  const mapped = await perfSpan("mapping",()=>mapOperationalQueryToLocalData(shopRecordsFor(actor.role, rawData)));

  return {
    complete: hit.length === 0,
    limitsHit: Array.from(new Set(hit)),
    data: {
      ...mapped,
      ...businessPeople,
      businessGroup: {
        id: actor.businessGroupId,
        name: String(groupRow.data?.name || "Business"),
        business_type: "hybrid",
        created_at: new Date().toISOString(),
        is_demo: Boolean(groupRow.data?.is_demo ?? actor.isDemo),
      },
    },
  };
}
