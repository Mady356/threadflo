import {loadBusinessPeople} from './people';
import { perfSpan } from "@/lib/server/performance";
import { mapConcurrent } from "@/lib/async-work";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { limitsHit, scopeOperationalRows, type SnapshotRow } from "@/lib/server/operational/snapshot";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { mapOperationalQueryToLocalData } from "@/lib/operational/map-query";
import { allowedEntities } from "@/lib/server/sales-workspace";
import { visibleProductionJob } from "@/lib/server/store-record-visibility";
import { canAccessFunction } from "@/lib/function-access";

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

type QueryError = { message?: string; code?: string } | null;

function missingRelation(error: QueryError) {
  const message = error?.message || "";
  return error?.code === "42P01" || error?.code === "PGRST205" || /does not exist|schema cache/i.test(message);
}

async function rowsForParents(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  table: string,
  column: string,
  ids: string[],
  limit: number,
) {
  if (!ids.length) return { data: [] as SnapshotRow[], truncated: false };
  const chunks = Array.from({length: Math.ceil(ids.length / 80)}, (_, index) => ids.slice(index * 80, index * 80 + 80));
  const out: SnapshotRow[] = [];
  for (let start = 0; start < chunks.length && out.length < limit; start += 4) {
    const results = await mapConcurrent(chunks.slice(start, start + 4), 4, async chunk => {
      const res = await perfSpan(`db_${table}`,()=>admin.from(table).select("*").in(column, chunk).limit(limit - out.length));
      if (res.error) throw new Error(res.error.message);
      return (res.data || []) as SnapshotRow[];
    });
    out.push(...results.flat());
  }
  return { data: out.slice(0, limit), truncated: out.length >= limit };
}

/**
 * Canonical operational snapshot for the actor's business, exactly as
 * /api/operational/query returns it. Child rows are loaded only for parents
 * that belong to that business.
 */
export async function loadOperationalSnapshot(actor: OperationalActor) {
  const admin = createSupabaseAdminClient();
  const bg = actor.businessGroupId;
  const peopleTask = loadBusinessPeople(admin,actor);

  // Group metadata is independent of operational parent queries.
  const groupTask=perfSpan('db_group',()=>admin.from("business_groups").select("id, name, is_demo").eq("id",bg).maybeSingle());

  const [
    products,
    units,
    movements,
    purchases,
    sales,
    jobs,
    locations,
    parties,
    companyEntities,
    accounting,
    media,
    businessPeople,
  ] = await Promise.all([
    perfSpan("db_products",()=>admin.from("products").select("*").eq("business_group_id", bg).limit(PARENT_LIMITS.products)),
    perfSpan("db_inventory_units",()=>admin.from("inventory_units").select("*, products!inner(business_group_id)").eq("products.business_group_id", bg).limit(PARENT_LIMITS.units)),
    perfSpan("db_inventory_movements",()=>admin.from("inventory_movements").select("*").eq("business_group_id", bg).order("created_at", { ascending: false }).limit(PARENT_LIMITS.movements)),
    perfSpan("db_purchase_entries",()=>admin.from("purchase_entries").select("*").eq("business_group_id", bg).order("created_at", { ascending: false }).limit(PARENT_LIMITS.purchases)),
    perfSpan("db_sale_entries",()=>admin.from("sale_entries").select("*").eq("business_group_id", bg).order("created_at", { ascending: false }).limit(PARENT_LIMITS.sales)),
    perfSpan("db_production_jobs",()=>admin.from("production_jobs").select("*").eq("business_group_id", bg).limit(PARENT_LIMITS.jobs)),
    perfSpan("db_inventory_locations",()=>admin.from("inventory_locations").select("*").eq("business_group_id", bg).limit(PARENT_LIMITS.locations)),
    perfSpan("db_external_parties",()=>admin.from("external_parties").select("*").eq("business_group_id", bg).limit(PARENT_LIMITS.parties)),
    perfSpan("db_company_entities",()=>admin.from("company_entities").select("*").eq("business_group_id", bg).limit(PARENT_LIMITS.companyEntities)),
    perfSpan("db_accounting_transactions",()=>admin.from("accounting_transactions").select("*").eq("business_group_id", bg).order("created_at", { ascending: false }).limit(PARENT_LIMITS.accounting)),
    perfSpan("db_media_assets",()=>admin.from("media_assets").select("*").eq("business_group_id", bg).limit(PARENT_LIMITS.media)),
    peopleTask,
  ]);

  const groupRow=await groupTask;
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

  const hit = limitsHit([
    { name: "products", rows: products.data?.length || 0, limit: PARENT_LIMITS.products },
    { name: "inventoryUnits", rows: units.data?.length || 0, limit: PARENT_LIMITS.units },
    { name: "movements", rows: movements.data?.length || 0, limit: PARENT_LIMITS.movements },
    { name: "purchases", rows: purchases.data?.length || 0, limit: PARENT_LIMITS.purchases },
    { name: "sales", rows: sales.data?.length || 0, limit: PARENT_LIMITS.sales },
    { name: "jobs", rows: jobs.data?.length || 0, limit: PARENT_LIMITS.jobs },
    { name: "purchaseLines", rows: purchaseLines.data.length, limit: CHILD_LIMIT },
    { name: "saleLines", rows: saleLines.data.length, limit: CHILD_LIMIT },
  ]);
  if (purchaseLines.truncated) hit.push("purchaseLines");
  if (saleLines.truncated) hit.push("saleLines");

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

  const mapped = await perfSpan("mapping",()=>mapOperationalQueryToLocalData(rawData));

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
