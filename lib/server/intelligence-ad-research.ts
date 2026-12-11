import { Pool } from "pg";
import { readRelationalState } from "@/lib/provider-normalizers/postgres-destination";
import { reconcile } from "@/lib/provider-normalizers/reconciliation";
import { inventoryHealth, salesByVariant } from "@/lib/provider-normalizers/reports";
import type { PilotSettings } from "@/lib/intelligence/creative/pilot-authority";
import { AuthError } from "./auth";
import { creativePool } from "./intelligence-creative";
import { scope } from "./intelligence-workspace";
import type { OperationalActor } from "./operational/authz";
import type { ResearchSignals } from "@/lib/intelligence/creative/autonomous";
import { merchantMetaAdsReleased } from "@/lib/integrations/meta-ads/availability";

/** Read rules stay with current branch scope. Only aggregate, exact-product records
 * cross into planning. Connected account metadata never establishes product attribution. */
const missingShopify={id:"shopify-coverage",summary:"Exact Shopify availability and sales could not be established for this product.",
  limitation:"Requires a reviewed shop and variant link, current scoped collector data and a canonical reporting grant. No merchant price or stock claim is inferred."};

async function shopifySignal(actor:OperationalActor,branch:string,product:string,project?:string):Promise<ResearchSignals[number]> {
  const connectionString=process.env.THREADFLO_AD_CANONICAL_DATABASE_URL;
  if (!project || !connectionString) return missingShopify;
  const endpoint=new URL(connectionString);
  if (!["127.0.0.1","localhost"].includes(endpoint.hostname)) return missingShopify;
  const {rows:[link]}=await creativePool().query<{mapping:NonNullable<PilotSettings["shopify"]>}>(`select c.settings->'shopify' mapping
    from intelligence_creative.ad_pilot_profiles c join intelligence_creative.projects p on p.id=c.project
    where p.id=$1 and p.business=$2 and p.branch=$3 and p.product=$4 and p.actor=$5`,
    [project,actor.businessId,branch,product,actor.userId]);
  if (!link?.mapping) return missingShopify;
  const reports=new Pool({connectionString,max:1,connectionTimeoutMillis:3000,statement_timeout:5000});
  try {
    const state=await readRelationalState(reports,actor.businessId,"merchant");
    const {account,variant}=link.mapping;
    const now=new Date(),end=now.toISOString();
    const window={from:new Date(now.getTime()-30*86_400_000).toISOString(),to:end,days:30};
    const filter={providerAccountId:account};
    const sales=salesByVariant(state,window,end,filter);
    const inventory=inventoryHealth(state,reconcile(state),window,end,180,filter);
    const sold=sales.rows.find(row=>row.variantRef===variant);
    const stock=inventory.rows.find(row=>row.variantRef===variant);
    if (!sold && !stock) return missingShopify;
    return {id:"shopify-canonical",summary:`Exact linked Shopify variant. Current units on observed order lines: ${sold?.unitsCurrent??"unavailable"}. Shopify available-to-sell snapshot: ${stock?.availableToSell??"unavailable"}.`,
      limitation:`Shopify collector evidence only. Sales coverage: ${sales.status}. Inventory coverage: ${inventory.status}. Neither operational inventory, current prices nor product demand is inferred.`,
      observedAt:undefined};
  } catch {
    return missingShopify;
  } finally { await reports.end(); }
}

export async function authorisedCommerceSignals(actor:OperationalActor,branch:string,product:string,project?:string):Promise<ResearchSignals> {
  const db=creativePool();
  const signals:ResearchSignals=[];
  try { await scope(actor,branch,"sales"); }
  catch (error) {
    if (!(error instanceof AuthError) || ![403,404].includes(error.status)) throw error;
    return [missingShopify,{id:"return-coverage",summary:"Return history is outside the active sales scope.",
      limitation:"No inference about product returns or buyer demand."}];
  }
  signals.push(await shopifySignal(actor,branch,product,project));
  const {rows}=await db.query<{category:string;events:number;last:Date|null}>(`select category,count(*)::int events,max(created_at) last from (
    select created_at,case
      when reason ~* '\\m(fit|size|tight|loose)\\M' then 'fit or size'
      when reason ~* '\\m(damage|damaged|defect|defective)\\M' then 'condition'
      when reason ~* '\\m(colour|color|shade)\\M' then 'colour'
      else 'other or unspecified' end category
    from public.sales_returns where business_group_id=$1 and company_entity_id=$2 and product_id=$3
      and created_at>=now()-interval '90 days' and status='posted'
  ) returns group by category order by category`,[actor.businessGroupId,branch,product]);
  signals.push({id:"recorded-returns",summary:rows.length?rows.map(row=>`${row.category}: ${row.events} posted return record(s)`).join(". ")
    :"No exact-product posted return records were found in the last 90 days.",
    limitation:"Threadflo recorded returns. Reason categories are coarse derived groupings. Coverage and return rate are unverified.",
    observedAt:rows.flatMap(row=>row.last?[row.last.toISOString()]:[]).sort().at(-1)});
  if (actor.role==="owner" || actor.role==="admin") {
    const {rows:[meta]}=await db.query<{ready:boolean}>(`select exists(select 1 from public.meta_ads_connections
      where business_id=$1 and ad_account_id is not null and 'ads_read'=any(granted_permissions)
      and (token_expires_at is null or token_expires_at>now())) ready`,[actor.businessId]);
    signals.push({id:"meta-coverage",summary:merchantMetaAdsReleased&&meta.ready?"A Meta Ads read account is available. Exact-product campaign evidence requires a verified link."
      :"No released account-level Meta Ads read is usable for this project.",
      limitation:"An account connection alone does not link ad activity to this product. Reviewed campaign observations can be supplied in Creative."});
  }
  return signals;
}
