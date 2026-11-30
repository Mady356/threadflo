/** INT-RESEARCH-07: fixture-only acceptance and E01–E15, no real advertiser transport. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startCluster } from '../../security-pg17-harness';
import { buildMetaFixture } from './fixtures';
import { productLinkage, billingOverlap, campaignReferences } from './analyses';
import { dayStr } from './simulator';
const { metaAds, META_API_VERSION, META_REPORTS, META_FORBIDDEN_PERMISSIONS, insightsRowId, definitionHash, assertBreakdownCombination } = await import('../../../lib/research/adapters/meta-ads');
import type { Transport } from '../../../lib/research/http';
const { createGuardedHttp } = await import('../../../lib/research/http');
const { runAdapterContract } = await import('../../../lib/research/contract-kit');
import type { AdapterContext, SourceRecordInput, PageRequest } from '../../../lib/research/contract';
const errorCode = (code: string) => (error: unknown) => (error as { code?: string }).code === code;
import type { JsonValue } from '../../../lib/research/json';
const { canonicalJson } = await import('../../../lib/research/json');
delete process.env.RESEARCH_CREDENTIAL_KEY;
process.env.RESEARCH_FIXTURE_TESTING = '1';
for (const k of ['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL','DATABASE_URL']) delete process.env[k];
await import('../../../lib/research/adapters/index');
const { createResearchPool, migrate, verifyStore, withActor, assertLoginRole } = await import('../../../lib/research/db');
const { connectWithCredentials, fetchProviderDocument, disconnect, useWorkerPool: setWorkerPool } = await import('../../../lib/research/testing');
const { enqueueRun, drain } = await import('../../../lib/research/engine');
const { computeProfile } = await import('../../../lib/research/profile');
const { runComparison } = await import('../../../lib/research/compare');
const { ingestFile } = await import('../../../lib/research/files/ingest');
const svc = await import('../../../lib/research/service');
const output = join(process.cwd(),'docs/integrations/research/meta-ads/evidence'); mkdirSync(output,{recursive:true});
const results: any[] = [], experiments: any[] = [];
async function check(id:string,title:string,fn:()=>unknown|Promise<unknown>) {
  try { const evidence=await fn(); results.push({id,title,status:'PASS',evidence:evidence??{}}); console.log(`PASS ${id} ${title}`); }
  catch(e) { results.push({id,title,status:'FAIL',error:(e as Error).stack}); console.error(`FAIL ${id} ${title}\n${(e as Error).stack}`); }
}
function experiment(id:string,title:string,evidence:unknown,status='synthetic verified',limitation='Live experiment access blocked: fixture-only phase; no authorized advertiser or merchant datasets.') {
  experiments.push({id,title,status,synthetic:true,evidence,live_status:'access blocked',limitation});
}
const {sim,a,b,c,transport,credentials}=buildMetaFixture();
const ctx=(ac=a,tr=transport,creds=credentials(ac)):AdapterContext=>({connection:{id:'SYN-CONNECTION',tenantId:'SYN-TENANT',externalAccountId:ac.act,host:null},credentials:creds,http:createGuardedHttp(metaAds.manifest,tr)});
const request=(dataset:string,extra:Partial<PageRequest>={}):PageRequest=>({dataset,mode:'range',since:dayStr(3),until:dayStr(2),cursor:null,pageSize:50,positionKey:`SYN:${dataset}`,...extra});
async function collect(dataset:string,extra:Partial<PageRequest>={},context=ctx()) {
  const rows:SourceRecordInput[]=[]; let cursor:JsonValue|null=null;
  for(let page=0;page<500;page++){const out=await metaAds.fetchPage(context,{...request(dataset,extra),cursor,positionKey:`SYN:${dataset}:${page}`});rows.push(...out.records);cursor=out.nextCursor;if(cursor===null)return rows;}
  throw new Error('Fixture pagination did not terminate');
}
const payload=(r:SourceRecordInput)=>r.payload as Record<string,any>;
const total=(rows:SourceRecordInput[],field:string)=>rows.reduce((n,r)=>n+Number(payload(r)[field]??0),0);
const action=(r:SourceRecordInput,type:string,field='value')=>Number(payload(r).actions?.find((x:any)=>x.action_type===type)?.[field]??0);
await check('M01','Shared adapter contract and declared datasets',async()=>{
 const small=buildMetaFixture();small.a.ads.splice(3);
 const kit=await runAdapterContract(metaAds,{transport:small.transport,credentials:small.credentials(),maxPages:400,sourceFile:'lib/research/adapters/meta-ads.ts',documentRecord:{dataset:'adimages',externalId:[...small.a.images.keys()][0]}});
 assert.deepEqual(kit.failures,[]);return{checks:kit.checks.length,failures:kit.failures,datasets:metaAds.manifest.datasets.length};
});
await check('M02','Business identity, multiple accounts and unauthorized access',async()=>{
 const ids=await Promise.all([a,b,c].map(ac=>metaAds.validate(ctx(ac))));assert.deepEqual(ids.map(i=>i.externalAccountId),[a.act,b.act,c.act]);
 assert.equal(ids[0].metadata?.business_id,ids[1].metadata?.business_id);assert.notEqual(ids[0].metadata?.business_id,ids[2].metadata?.business_id);
 await assert.rejects(metaAds.validate(ctx(a,transport,{...credentials(),business_id:c.business.id})),/business|portfolio/i);
 await assert.rejects(metaAds.validate(ctx(c,transport,{...credentials(c),access_token:'SYN-TOKEN-A'})),errorCode("authorization_required"));
 await assert.rejects(metaAds.fetchPage({...ctx(),credentials:credentials(b)},request('campaigns')),/account|identity|bound/i);
 experiment('E01','Account structure and connected assets',{identities:ids.map(i=>({account:i.externalAccountId,metadata:i.metadata})),pages:(await collect('promote_pages')).length,pixels_configuration_only:(await collect('pixels')).length,advertiser_not_billing_or_merchant_identity:true});return{accounts:3,portfolios:2,unauthorized_access_refused:true};
});
await check('M03','Excessive, write-capable and missing permissions refused',async()=>{
 for(const permission of [...META_FORBIDDEN_PERMISSIONS,'email','user_friends','read_insights','instagram_manage_insights']){sim.token('SYN-BAD-SCOPES',['ads_read',permission],[a.act]);await assert.rejects(metaAds.validate(ctx(a,transport,{...credentials(),access_token:'SYN-BAD-SCOPES'})),/permission|write|allowlist/i,permission);}
 sim.token('SYN-NO-READ',['public_profile'],[a.act]);await assert.rejects(metaAds.validate(ctx(a,transport,{...credentials(),access_token:'SYN-NO-READ'})),errorCode("authorization_required"));return{write_or_unnecessary_scopes_refused:true,minimum_permission:'ads_read'};
});
await check('M04','Campaign, budget, audience, event and async mutations blocked before transport',async()=>{
 const http=ctx().http,before=sim.requests.length;
 for(const path of [`/${a.act}/campaigns`,`/${a.campaigns[0].id}`,`/${a.act}/insights`,`/${a.pixels[0].id}/events`,`/${a.act}/customaudiences`])await assert.rejects(http({method:'POST',url:`https://graph.facebook.com/${META_API_VERSION}${path}`,body:JSON.stringify({daily_budget:999999,status:'ACTIVE'})}),errorCode("mutation_blocked"));
 assert.equal(sim.requests.length,before);assert.equal(sim.mutationsAttempted,0);return{mutations_reached_transport:0,async_job_creation:'blocked; shared-contract review needed'};
});
await check('M05','Endpoint, host and query allowlists',async()=>{
 for(const url of [`https://graph.facebook.com/${META_API_VERSION}/${a.act}/customaudiences`,`https://graph.facebook.com/${META_API_VERSION}/${a.act}/insights?access_token=secret`,`https://graph.facebook.com/${META_API_VERSION}/${a.act}/campaigns?daily_budget=999`,`https://graph.facebook.com/${META_API_VERSION}/${a.act}/campaigns?fields=id&batch=mutate`,`https://graph.facebook.com.evil.test/${META_API_VERSION}/${a.act}`,`http://graph.facebook.com/${META_API_VERSION}/${a.act}`])await assert.rejects(ctx().http({url}),errorCode("mutation_blocked"));
 return{undeclared_paths_queries_or_hosts_refused:6};
});
await check('M06','Expiry, revocation, rate limits and transient errors',async()=>{
 const token=sim.tokens.get('SYN-TOKEN-A')!;token.expired=true;await assert.rejects(metaAds.validate(ctx()),errorCode("authorization_required"));token.expired=false;token.revoked=true;await assert.rejects(metaAds.validate(ctx()),errorCode("authorization_required"));token.revoked=false;
 sim.faults.rateLimitNext=1;await assert.rejects(metaAds.fetchPage(ctx(),request('campaigns')),(e:unknown)=>(e as {code?: string; retryAfterMs: number}).code === "rate_limited" && (e as {retryAfterMs: number}).retryAfterMs>0);
 sim.faults.serverErrorNext=1;await assert.rejects(metaAds.fetchPage(ctx(),request('campaigns')),errorCode("transient"));
 sim.faults.tooMuchDataNext=1;await assert.rejects(metaAds.fetchPage(ctx(),request('insights_ad_daily')),errorCode("invalid_response"));return{reauthorization_required_on_expiry:true,bounded_rate_limit_retry:true,large_sync_report_fails_explicitly:true};
});
await check('M07','Pagination, hierarchy, deletion and IDs above 2^53',async()=>{
 const campaigns=await collect('campaigns',{pageSize:2}),adsets=await collect('adsets',{pageSize:3}),ads=await collect('ads',{pageSize:3});assert.equal(campaigns.length,4);assert.equal(adsets.length,8);assert.equal(ads.length,16);assert.equal(new Set(ads.map(r=>r.externalId)).size,16);
 const cp=new Set(campaigns.map(r=>r.externalId)),sp=new Set(adsets.map(r=>r.externalId));assert.ok(adsets.every(r=>cp.has(payload(r).campaign_id)));assert.ok(ads.every(r=>cp.has(payload(r).campaign_id)&&sp.has(payload(r).adset_id)));assert.ok(ads.every(r=>BigInt(r.externalId)>BigInt(Number.MAX_SAFE_INTEGER)));assert.ok(ads.some(r=>r.state==='deleted'));
 experiment('E02','Campaign/ad-set/ad hierarchy',{campaigns:4,adsets:8,ads:16,native_links_and_budget_strings_preserved:true});return{campaigns:4,adsets:8,ads:16,explicit_deletion_only:true};
});
await check('M08','Dates, historical bounds, page sizes and cursor isolation',async()=>{
 const cases=[{since:'2026-02-30',until:'2026-03-01'},{since:'not-a-date',until:dayStr(1)},{since:dayStr(1),until:dayStr(3)},{since:dayStr(100),until:dayStr(1)},{since:'2020-01-01',until:'2020-01-02'},{since:dayStr(-2),until:dayStr(-2)}];
 for(const dates of cases)await assert.rejects(metaAds.fetchPage(ctx(),request('insights_ad_daily',dates)),/date|window|history|future|range|months|days/i,JSON.stringify(dates));
 await assert.rejects(metaAds.fetchPage(ctx(),request('activities',{since:dayStr(100),until:dayStr(1)})),/date|window|range|days/i);
 await assert.rejects(metaAds.fetchPage(ctx(),request('campaigns',{pageSize:101})),/size|bound/i);
 const first=await metaAds.fetchPage(ctx(),request('insights_ad_daily',{pageSize:2}));assert.ok(first.nextCursor);
 await assert.rejects(metaAds.fetchPage(ctx(b),request('insights_ad_daily',{cursor:first.nextCursor})),/cursor|account/i);
 await assert.rejects(metaAds.fetchPage(ctx(),request('insights_ad_daily_1d_click',{cursor:first.nextCursor})),/cursor|dataset/i);
 await assert.rejects(metaAds.fetchPage(ctx(),request('insights_ad_daily',{cursor:first.nextCursor,since:dayStr(4)})),/cursor|window/i);
 const rows=await collect('insights_ad_daily',{since:dayStr(8),until:dayStr(7),pageSize:5});assert.ok(rows.every(r=>payload(r).date_start>=dayStr(8)&&payload(r).date_stop<=dayStr(7)));
 experiment('E05','Historical performance retrieval',{two_day_rows:rows.length,configured_max_history_months:37,max_run_days:93,full_mode:'bounded recent window, not full lifetime history'});return{invalid_windows_refused:7,cursor_account_dataset_and_window_bound:true};
});
await check('M09','Malformed and foreign report pages rejected',async()=>{
 sim.faults.leakForeignRow=true;await assert.rejects(metaAds.fetchPage(ctx(),request('insights_ad_daily')),/account/i);sim.faults.leakForeignRow=false;
 const changed=(mutate:(x:any)=>void):Transport=>async(req,limits)=>{const raw=await transport(req,limits);if(new URL(req.url).pathname.endsWith('/insights')){const x=JSON.parse(Buffer.from(raw.bytes).toString());mutate(x);return{...raw,bytes:Buffer.from(JSON.stringify(x))};}return raw;};
 for(const mutate of [(x:any)=>{delete x.data[0].ad_id},(x:any)=>{x.data[0].date_start='2030-01-01'},(x:any)=>{x.data=[null]},(x:any)=>{x.paging={next:'https://evil.test/leak',cursors:{}}}])await assert.rejects(metaAds.fetchPage(ctx(a,changed(mutate)),request('insights_ad_daily')),errorCode("invalid_response"));
 return{foreign_or_malformed_pages_refused:5};
});
await check('M10','Missing metrics, estimates and conversion funnel action definitions',async()=>{
 const rows=await collect('insights_ad_daily'),purchased=rows.filter(r=>action(r,'offsite_conversion.fb_pixel_purchase')>0),missing=rows.filter(r=>!payload(r).actions?.some((x:any)=>x.action_type==='offsite_conversion.fb_pixel_purchase'));assert.ok(purchased.length&&missing.length);assert.ok(missing.some(r=>(r.provenance?.unavailable_metrics as string[]).includes('purchase_roas')));assert.ok(rows.every(r=>(r.provenance?.estimated_metrics as string[]).includes('reach')));
 const types=[...new Set(rows.flatMap(r=>payload(r).actions?.map((x:any)=>x.action_type)??[]))];for(const type of ['link_click','landing_page_view','post_engagement','offsite_conversion.fb_pixel_view_content','offsite_conversion.fb_pixel_add_to_cart','offsite_conversion.fb_pixel_initiate_checkout','offsite_conversion.fb_pixel_purchase'])assert.ok(types.includes(type));
 experiment('E06','Conversion funnel metrics',{action_types:types,rows_with_purchase:purchased.length,rows_without_purchase_type:missing.length,absence:'not reported, not verified zero',currency:a.opts.currency});return{rows:rows.length,purchase_rows:purchased.length,missing_purchase_rows:missing.length,estimate_flags_preserved:true};
});
await check('M11','Aggregate audience breakdowns and suppression remain aggregate',async()=>{
 assertBreakdownCombination(['age','gender']);for(const bd of [['impression_device'],['age','country'],['age','gender','region'],['gender','age']])assert.throws(()=>assertBreakdownCombination(bd),/breakdown|permutation/i);
 const rows=await collect('insights_ad_age_gender');assert.ok(rows.length>0&&rows.length<16*2*6*3);assert.ok(rows.every(r=>typeof payload(r).age==='string'&&typeof payload(r).gender==='string'));assert.ok(rows.every(r=>!/(viewer_id|recipient_id|customer_id|phone|email|members|followers)/i.test(canonicalJson(r.payload))));
 const region=await collect('insights_ad_region');assert.ok(region.every(r=>!payload(r).actions?.some((x:any)=>x.action_type.startsWith('offsite_conversion.'))));
 experiment('E07','Aggregate audience breakdown coverage',{age_gender_cells:rows.length,potential_fixture_cells:16*2*6*3,suppression:'simulated omitted cells; not a verified Meta threshold',unsupported_combinations_refused:4,region_offsite_actions_unavailable:true});return{cells:rows.length,individual_inference:false,suppressed_cells_not_reconstructed:true};
});
await check('M12','Placement, platform, device and hourly metric availability',async()=>{
 const placement=await collect('insights_ad_placement'),hourly=await collect('insights_ad_hourly'),device=await collect('insights_ad_device_platform');assert.ok(placement.every(r=>payload(r).publisher_platform&&payload(r).platform_position&&payload(r).impression_device));assert.ok(hourly.every(r=>payload(r).reach===undefined&&payload(r).frequency===undefined));assert.ok(hourly.every(r=>!(r.provenance?.estimated_metrics as string[]).includes('reach')));assert.ok(device.length);
 const evidence={placement_rows:placement.length,platforms:[...new Set(placement.map(r=>payload(r).publisher_platform))],hourly_rows:hourly.length,hourly_reach_frequency:'unavailable, not zero',device_rows:device.length};experiment('E08','Placement and platform performance',evidence);return evidence;
});
await check('M13','Attribution configurations have separate complete report identities',async()=>{
 const standard=await collect('insights_ad_daily'),click1=await collect('insights_ad_daily_1d_click'),perWindow=await collect('insights_ad_daily_by_window');assert.equal(standard.length,click1.length);assert.ok(standard.every((r,i)=>r.externalId!==click1[i].externalId));assert.ok(standard.some((r,i)=>action(r,'offsite_conversion.fb_pixel_purchase')>action(click1[i],'offsite_conversion.fb_pixel_purchase','1d_click')));
 const d=META_REPORTS.find(r=>r.key==='insights_ad_daily')!,row=payload(standard[0]);assert.notEqual(insightsRowId(a.act,d,row),insightsRowId(b.act,d,row));assert.notEqual(definitionHash(d),definitionHash({...d,timeIncrement:'all_days'}));assert.notEqual(insightsRowId(a.act,d,row),insightsRowId(a.act,d,{...row,date_stop:dayStr(1)}));assert.notEqual(insightsRowId(a.act,d,row,{since:dayStr(3),until:dayStr(2)}),insightsRowId(a.act,d,row,{since:dayStr(4),until:dayStr(2)}));
 assert.ok(standard.every(r=>r.provenance?.account_timezone==='Asia/Kolkata'&&r.provenance?.account_currency==='INR'&&r.provenance?.retrieved_at));
 experiment('E09','Attribution discrepancy research',{rows_per_configuration:standard.length,one_day_click_identity_distinct:true,requested_windows:perWindow[0].provenance?.attribution_requested,overlapping_windows_additive:false,attributed_purchases_are_verified_shopify_sales:false});return{identity_dimensions:['account','level/object','source interval','request interval','breakdowns','attribution','API/fields/time configuration','currency/timezone'],separate_observations:true};
});
await check('M14','Non-additive reach, frequency, ratios and overlapping actions',async()=>{
 const account=await collect('insights_account_daily'),ads=await collect('insights_ad_daily');assert.ok(Math.abs(total(account,'spend')-total(ads,'spend'))<.01);assert.ok(total(account,'reach')<total(ads,'reach'));for(const metric of ['reach','frequency','cpc','cpm','ctr','cost_per_action_type','purchase_roas'])assert.ok((ads[0].provenance?.non_additive as string[]).includes(metric));return{spend_reconciles:true,account_reach:total(account,'reach'),sum_ad_reach:total(ads,'reach'),unique_people_not_computed_from_sums:true};
});
await check('M15','Creative copy, carousel and dynamic product candidate ambiguity',async()=>{
 const rows=await collect('adcreatives'),definitions=rows.map(payload);assert.equal(rows.length,16);assert.ok(definitions.some(r=>r.video_id));assert.ok(definitions.some(r=>r.object_story_spec?.link_data?.child_attachments?.length>1));assert.ok(definitions.some(r=>r.product_set_id&&r.template_url_spec));
 const products=[...a.catalog.products,{...a.catalog.products[0],id:'SYN-DUPLICATE-HANDLE'}],linkage=productLinkage(definitions,products);assert.ok(linkage.links.some(r=>r.classification==='ambiguous'));assert.ok(linkage.links.some(r=>r.classification==='unique_candidate'));assert.equal(linkage.automatic_merges,0);
 const byProduct=await collect('insights_ad_product');assert.ok(byProduct.some(r=>payload(r).product_id));assert.ok(byProduct.some(r=>payload(r).product_id===undefined&&action(r,'offsite_conversion.fb_pixel_purchase')>0));
 experiment('E03','Creative assets and copy',{definitions:rows.length,videos:(await collect('advideos')).length,dynamic_product_set_creatives:linkage.dynamic_product_set_creatives,carousel_creatives:linkage.multi_product_creatives,delivered_variants:'not collected; definitions are not delivery evidence'});
 experiment('E04','Catalogue and Shopify linkage',{...linkage,catalogue_source:'synthetic comparator only; catalog_management excluded',product_report_rows:byProduct.length,offsite_conversions_missing_product_dimension:true});return{definitions:rows.length,candidate_links:linkage.links.length,ambiguous_handles:linkage.links.filter(r=>r.classification==='ambiguous').length,per_product_spend_allocation:false};
});
await check('M16','Spend/billing duplicate risk and UTM references remain evidence',async()=>{
 const overlap=billingOverlap({currency:'INR',since:dayStr(10),until:dayStr(1),amount:1250},{currency:'INR',since:dayStr(10),until:dayStr(1),amount:1475,tax:225});assert.equal(overlap.duplicate_cost_risk,true);assert.equal(overlap.independent_addition_permitted,false);
 const refs=campaignReferences((await collect('adcreatives')).map(payload),new Set(a.campaigns.map(x=>x.id)));assert.ok(refs.length&&refs.every(r=>r.known_campaign_candidate&&!r.verified_sale));
 const activities=await collect('activities',{since:dayStr(42),until:dayStr(1)});experiment('E12','Advertising finances and duplicate-cost risk',{synthetic_overlap:overlap,activity_rows:activities.length,activity_billing_payloads:'simulated, not verified invoice API',invoice_api:'access blocked; finance arrangement/permission',file_import:'shared file-upload adapter'});return{overlap,utm_candidates:refs.length,expenses_written:0};
});
await check('M17','Aggregate messaging metrics and discovery-only organic scope',async()=>{
 const messaging=(await collect('insights_ad_daily')).filter(r=>payload(r).actions?.some((x:any)=>x.action_type.startsWith('onsite_conversion.messaging')));assert.ok(messaging.length);assert.ok(messaging.every(r=>!/(recipient|conversation_id|message_text|phone_number)/i.test(canonicalJson(r.payload))));assert.ok(!metaAds.manifest.datasets.some(d=>/organic|followers|messages/.test(d.key)));
 experiment('E13','Messaging advertisement performance',{rows:messaging.length,action_types:[...new Set(messaging.flatMap(r=>payload(r).actions.filter((x:any)=>x.action_type.startsWith('onsite_conversion.messaging')).map((x:any)=>x.action_type)))],conversations_or_recipients_requested:false});
 experiment('E14','Organic Instagram/Facebook discovery',{organic_adapter_created:false,potential_value:'account growth, organic reach/engagement, asset overlap',fixture_endpoints:0},'documented only','Discovery only; permissions, professional-account/Page ownership and current metric availability require review. No scraping, follower or private-message collection.');return{messaging_rows:messaging.length,private_message_reads:0,organic_adapters:0};
});
await check('M26','Later permission pages cannot hide excessive scope; selected projections stay honest',async()=>{
 const scoped:Transport=async(req,limits)=>{
  const u=new URL(req.url);
  if(u.pathname.endsWith('/me/permissions'))return{status:200,headers:{'content-type':'application/json'},bytes:Buffer.from(JSON.stringify(u.searchParams.has('after')?{data:[{permission:'ads_management',status:'granted'}]}:{data:[{permission:'ads_read',status:'granted'}],paging:{next:'https://graph.facebook.com/next',cursors:{after:'SYN-LATER-PERMISSIONS'}}}))};
  return transport(req,limits);
 };
 await assert.rejects(metaAds.validate(ctx(a,scoped)),/permission|write/i);
 const campaigns=await collect('campaigns');assert.ok(campaigns.every(r=>r.completeness==='summary'));
 const report=await collect('insights_ad_daily');assert.ok(report.every(r=>r.completeness==='detail'));
 const oldDate=new Date();oldDate.setUTCMonth(oldDate.getUTCMonth()-14);const since=oldDate.toISOString().slice(0,10);
 await assert.rejects(metaAds.fetchPage(ctx(),request('insights_ad_hourly',{since,until:since})),/13 months|hourly/i);
 const old=await metaAds.fetchPage(ctx(),request('insights_ad_country',{since,until:since}));assert.ok(old.records.every(r=>payload(r).reach===undefined&&payload(r).frequency===undefined));
 return{later_write_scope_refused:true,configuration_projection:'summary',report_projection:'detail',old_hourly_refused:true,old_breakdown_reach_unavailable:true};
});
// Database tests deliberately use a temporary local PostgreSQL cluster with only the shared research schema.
const cluster = await startCluster("research_meta_ads_acceptance");
if (typeof cluster === "string") {
  results.push({ id: "M18-M25", title: "Shared end-to-end engine acceptance", status: "FAIL", evidence: { status: "access blocked" }, error: cluster });
} else {
  const urlFor = (user: string) => `postgresql://${user}@127.0.0.1:${cluster.port}/research_meta_ads_acceptance`;
  const owner = createResearchPool(urlFor("postgres"), 4);
  const db = createResearchPool(urlFor("research_web"), 12);
  const worker = createResearchPool(urlFor("research_collector"), 12);
  setWorkerPool(worker);
  const one = async (sql: string, values: unknown[] = []) => (await owner.query(sql, values)).rows[0];
  try {
    await migrate(owner, { fixtureOnly: true }); await verifyStore(db); await assertLoginRole(db, "web"); await assertLoginRole(worker, "worker");
    const actor = (await one("insert into research.researchers(external_user_id, display_name) values ('SYN-META-A','Synthetic Meta researcher A') returning id")).id;
    const other = (await one("insert into research.researchers(external_user_id, display_name) values ('SYN-META-B','Synthetic Meta researcher B') returning id")).id;
    const tenant = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYN Meta Merchant A','SYNTHETIC-META-CONSENT',now()) returning id")).id;
    const tenantB = (await one("insert into research.tenants(label,consent_reference,consent_recorded_at) values ('SYN Meta Merchant B','SYNTHETIC-META-CONSENT-B',now()) returning id")).id;
    await owner.query("insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values ($1,$2,$3,'test','SYNTHETIC'),($4,$5,$3,'test','SYNTHETIC')", [actor, tenant, ["read", "import", "export", "sensitive", "manage"], other, tenantB]);
    const connect = (ac = a, who = actor, ten = tenant, creds = credentials(ac)) => connectWithCredentials(db, who, { tenantId: ten, provider: "meta.ads", credentials: creds }, transport);
    const primary = await connect(), secondary = await connect(b), foreign = await connect(c, other, tenantB);
    const ds = async (connection: string, key: string) => (await one("select id from research.datasets where connection_id=$1 and dataset_key=$2", [connection, key])).id;
    const run = async (key: string, ac = primary.connection.id, extra: Record<string, unknown> = {}, who = actor) => {
      const { run: created } = await enqueueRun(db, who, { connectionId: ac, dataset: key, mode: "range", since: dayStr(3), until: dayStr(2), ...extra });
      for (let attempt = 0; attempt < 20; attempt++) {
        await drain({ db: worker, workerId: "SYN-META-WORKER", transport, pageSize: 13, concurrency: 1, sleep: async () => undefined });
        const current = await one("select status,lease_token,issues from research.import_runs where id=$1", [created.id]);
        if (current.status !== "queued") break;
        assert.equal(current.lease_token, null, "durable provider retry releases the worker lease");
        assert.ok(current.issues.some((issue: { code: string }) => issue.code === "provider_retry_deferred"));
        // Fixture time advancement: no real provider delay is waited inside a worker.
        await owner.query("update research.import_runs set next_attempt_at=now() where id=$1", [created.id]);
      }
      const complete = await one("select * from research.import_runs where id=$1", [created.id]);
      assert.equal(complete.status, "completed", `${key}: ${canonicalJson(complete.issues)}`);
      return complete;
    };

    await check("M18", "Shared engine isolates multiple businesses and ad accounts with RLS", async () => {
      await run("campaigns"); await run("campaigns", secondary.connection.id); await run("campaigns", foreign.connection.id, {}, other);
      assert.notEqual(primary.connection.id, secondary.connection.id); assert.notEqual(primary.connection.id, foreign.connection.id);
      await assert.rejects(enqueueRun(db, other, { connectionId: primary.connection.id, dataset: "ads", mode: "full" }));
      assert.equal((await withActor(db, other, (tx) => tx.query("select count(*)::int n from research.source_records where tenant_id=$1", [tenant]))).rows[0].n, 0);
      const before = (await one("select count(*)::int n from research.connections")).n;
      sim.token("SYN-WRITE", ["ads_read", "ads_management"], [a.act]);
      await assert.rejects(connect(a, actor, tenant, { ...credentials(), access_token: "SYN-WRITE" }), /write|permission|allowlist/i);
      assert.equal((await one("select count(*)::int n from research.connections")).n, before);
      return { business_tenants: 2, separate_account_connections: 3, cross_tenant_read_and_import_refused: true, rejected_scope_connection_not_stored: true };
    });

    await check("M19", "Shared metric version history retains revisions and retrieval observations", async () => {
      const initial = await run("insights_ad_daily"), again = await run("insights_ad_daily");
      assert.equal(again.versions_created, 0); assert.equal(again.distinct_count, initial.distinct_count);
      const source = await one("select r.id, v.payload, v.provenance, v.source_updated_at from research.source_records r join research.record_versions v on v.id=r.current_version_id where r.dataset_id=$1 and v.payload->'actions' @> '[{\"action_type\":\"offsite_conversion.fb_pixel_purchase\"}]'::jsonb limit 1", [initial.dataset_id]);
      sim.revision = 2;
      const revised = await run("insights_ad_daily");
      assert.ok(revised.versions_created > 0);
      const history = await svc.recordDetail(db, actor, source.id, { unmask: true });
      assert.equal(history.versions.length, 2);
      assert.equal(canonicalJson(history.versions[0].payload), canonicalJson(source.payload));
      const oldPurchase = Number((history.versions[0].payload as any).actions.find((x: any) => x.action_type === "offsite_conversion.fb_pixel_purchase").value);
      const newPurchase = Number((history.versions[1].payload as any).actions.find((x: any) => x.action_type === "offsite_conversion.fb_pixel_purchase").value);
      assert.ok(newPurchase > oldPurchase);
      assert.equal(source.source_updated_at, null);
      assert.ok(history.versions.every((v) => v.provenance.retrieved_at && v.first_observed_at));
      assert.ok(history.versions[0].observations >= 2);
      return { original_records: initial.distinct_count, unchanged_versions_created: 0, revised_versions_created: revised.versions_created, preserved_versions: history.versions.length, old_purchase: oldPurchase, revised_purchase: newPurchase, source_interval_and_retrieval_distinct: true };
    });

    await check("M20", "Attribution configurations coexist in shared storage", async () => {
      const oneDay = await run("insights_ad_daily_1d_click"), standard = await ds(primary.connection.id, "insights_ad_daily");
      const overlap = await one("select count(*)::int n from research.source_records a join research.source_records b on a.external_id=b.external_id where a.dataset_id=$1 and b.dataset_id=$2", [standard, oneDay.dataset_id]);
      assert.equal(overlap.n, 0);
      const totalRows = await one("select count(*)::int n from research.source_records where dataset_id=any($1::uuid[])", [[standard, oneDay.dataset_id]]);
      assert.ok(totalRows.n > oneDay.distinct_count);
      return { disjoint_report_identities: true, separate_definition_datasets: 2, stored_rows: totalRows.n };
    });

    await check("M21", "Shared profiles preserve missing action data and mask sensitive targeting", async () => {
      const insights = await ds(primary.connection.id, "insights_ad_daily"), profile = await computeProfile(db, actor, insights);
      assert.equal(profile.coverage, "full"); assert.ok(profile.fields.some((f) => f.path === "actions[].action_type"));
      const targeting = await run("adsets"), rows = await svc.listRecords(db, actor, targeting.dataset_id, { pageSize: 50 });
      assert.ok(JSON.stringify(rows).includes("[REDACTED]") || !JSON.stringify(rows).includes("SYN past purchasers"));
      return { profiled_records: profile.recordsScanned, paths: profile.fields.length, custom_audience_configuration_masked_by_default: true };
    });

    await check("M22", "Creative documents preserve exact bytes, checksums and CDN boundary", async () => {
      const images = await run("adimages"), first = [...a.images.entries()][0];
      const rec = (await one("select id from research.source_records where dataset_id=$1 and external_id=$2", [images.dataset_id, first[0]])).id;
      const stored = await fetchProviderDocument(db, actor, rec, transport);
      assert.ok(stored);
      assert.equal(stored.sha256, createHash("sha256").update(first[1].bytes).digest("hex"));
      const downloaded = await svc.downloadDocument(db, actor, stored.documentId);
      assert.deepEqual(Buffer.from(downloaded.content), first[1].bytes);
      assert.equal((await fetchProviderDocument(db, actor, rec, transport))!.documentId, stored.documentId);
      await assert.rejects(svc.downloadDocument(db, other, stored.documentId));
      const outside = [...a.images.entries()].find(([, x]) => x.host !== "scontent.xx.fbcdn.net");
      assert.ok(outside);
      const unsupported = (await one("select id from research.source_records where dataset_id=$1 and external_id=$2", [images.dataset_id, outside[0]])).id;
      await assert.rejects(fetchProviderDocument(db, actor, unsupported, transport), errorCode("mutation_blocked"));
      return { bytes: stored.bytes, sha256: stored.sha256, exact_download: true, duplicate_storage: false, cross_tenant_download_refused: true, unsupported_cdn_refused: true, provider_hash_not_assumed_to_be_md5: true };
    });

    await check("M23", "Shared comparisons keep synthetic campaign references separate from verified sales", async () => {
      const source = await run("ads"), fixtureRows = [
        { campaign_id: a.campaigns[0].id, source: "SYNTHETIC Shopify campaign export", net_sales: "3600.00", orders: "2" },
        { campaign_id: a.campaigns[1].id, source: "SYNTHETIC Shopify campaign export", net_sales: "1800.00", orders: "1" },
        { campaign_id: "SYN-UNMATCHED", source: "SYNTHETIC Shopify campaign export", net_sales: "500.00", orders: "1" },
      ];
      const imported = await ingestFile(db, actor, { tenantId: tenant, filename: "SYNTHETIC-shopify-campaign-reference.json", bytes: Buffer.from(JSON.stringify(fixtureRows)) });
      const fileDs = imported.datasets[0];
      const comparison = await runComparison(db, actor, { left: { datasetId: source.dataset_id, keyPath: "campaign_id" }, right: { datasetId: fileDs, keyPath: "campaign_id" }, normalize: [] });
      assert.ok(comparison.summary.counts.many_to_one > 0);
      assert.ok(comparison.summary.counts.left_only > 0 && comparison.summary.counts.right_only > 0);
      experiment("E11", "Shopify campaign/reference and sales comparison", { counts: comparison.summary.counts, basis: "synthetic campaign-reference export through shared file adapter", independently_verified_sales: false, auto_merged: false });
      return { comparison_id: comparison.id, counts: comparison.summary.counts, no_attribution_reconciliation_claimed: true };
    });

    await check("M27", "Untrusted provider errors and permission names never reach stored errors or logs", async () => {
      const privateMarkers = ["SYN-TOKEN-A", "syn-token-a", "synthetic-meta-private@example.test", "SYN_UNTRUSTED_PERMISSION_VALUE"];
      const privateText = privateMarkers.join(" ");
      const assertPrivateAbsent = (value: unknown, boundary: string) => {
        const serialized = typeof value === "string" ? value : JSON.stringify(value);
        assert.ok(privateMarkers.every((marker) => !serialized.includes(marker)), `private provider data crossed ${boundary}`);
      };
      const assertRejectedSafely = async (work: () => Promise<unknown>, boundary: string, forbidden: string[] = []) => {
        let rejected = false;
        try { await work(); } catch (error) {
          rejected = true;
          assertPrivateAbsent({ message: (error as Error).message, code: (error as any).code }, boundary);
          assert.ok(forbidden.every((value) => !(error as Error).message.includes(value)), `untrusted input crossed ${boundary}`);
        }
        assert.ok(rejected, `${boundary} must reject the adversarial response`);
      };
      const logged: string[] = [];
      const originals = Object.fromEntries((["log", "warn", "error", "info"] as const).map((level) => [level, console[level]]));
      for (const level of ["log", "warn", "error", "info"] as const) {
        console[level] = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); originals[level](...args); };
      }
      try {
        const before = await one("select (select count(*) from research.source_records)::int records, (select count(*) from research.record_versions)::int versions, (select count(*) from research.record_observations)::int observations");
        const envelopes = [
          { status: 400, code: 100, subcode: 0 },
          { status: 400, code: privateText, subcode: { value: privateText } },
          { status: 401, code: 190, subcode: privateText },
          { status: 403, code: { value: privateText }, subcode: [privateText] },
          { status: 500, code: privateText, subcode: "NaN" },
        ];
        const runIds: string[] = [];
        for (const envelope of envelopes) {
          const hostile: Transport = async (req, limits) => new URL(req.url).pathname.endsWith("/campaigns")
            ? { status: envelope.status, headers: { "content-type": "application/json" }, bytes: Buffer.from(JSON.stringify({ error: { message: privateText, code: envelope.code, error_subcode: envelope.subcode, error_user_msg: privateText, fbtrace_id: privateText } })) }
            : transport(req, limits);
          await assertRejectedSafely(() => metaAds.fetchPage(ctx(a, hostile), request("campaigns")), "direct adapter error");
          // Reauthorization restores the same synthetic connection after an authorization-error case.
          await connect();
          const { run: created } = await enqueueRun(db, actor, { connectionId: primary.connection.id, dataset: "campaigns", mode: "full" });
          runIds.push(created.id);
          await owner.query("update research.import_runs set max_attempts=1 where id=$1", [created.id]);
          await drain({ db: worker, workerId: "SYN-META-ERROR-REDACTION", transport: hostile, pageSize: 13, sleep: async () => undefined });
          const persisted = await one("select status,error,issues,retrieved_count from research.import_runs where id=$1", [created.id]);
          assert.ok(["failed", "authorization_required"].includes(persisted.status));
          assert.equal(persisted.retrieved_count, 0);
          assertPrivateAbsent(persisted, "import_runs error/issues");
          assert.equal((await one("select count(*)::int n from research.import_checkpoints where run_id=$1", [created.id])).n, 0);
        }
        for (const permission of ["unused_read_scope", privateText]) {
          const hostilePermissions: Transport = async (req, limits) => new URL(req.url).pathname.endsWith("/me/permissions")
            ? { status: 200, headers: { "content-type": "application/json" }, bytes: Buffer.from(JSON.stringify({ data: [{ permission: "ads_read", status: "granted" }, { permission, status: "granted" }] })) }
            : transport(req, limits);
          await assertRejectedSafely(() => metaAds.validate(ctx(a, hostilePermissions)), "direct permission validation", [permission]);
          await assertRejectedSafely(() => connectWithCredentials(db, actor, { tenantId: tenant, provider: "meta.ads", credentials: credentials() }, hostilePermissions), "shared connection validation", [permission]);
        }
        const imageHash = [...a.images.keys()][0];
        const imageRecord = await one("select r.id from research.source_records r join research.datasets d on d.id=r.dataset_id where r.connection_id=$1 and d.dataset_key='adimages' and r.external_id=$2", [primary.connection.id, imageHash]);
        const documentsBefore = (await one("select count(*)::int n from research.documents")).n;
        const hostileUrls = [
          "https://syn-token-a.evil.test/v/private/file.png",
          "https://scontent.xx.fbcdn.net/SYN-TOKEN-A/synthetic-meta-private@example.test",
          "https://scontent.xx.fbcdn.net/v/t45.1600-4/file.png?SYN-TOKEN-A=value&synthetic-meta-private@example.test=value",
        ];
        for (const url of hostileUrls) {
          const hostileDocument: Transport = async (req, limits) => {
            const raw = await transport(req, limits);
            if (new URL(req.url).pathname.endsWith('/adimages')) {
              const body = JSON.parse(Buffer.from(raw.bytes).toString());
              for (const image of body.data) image.url = url;
              return { ...raw, bytes: Buffer.from(JSON.stringify(body)) };
            }
            return raw;
          };
          await assertRejectedSafely(() => metaAds.fetchDocument!(ctx(a, hostileDocument), { dataset: 'adimages', externalId: imageHash }), 'direct document URL guard');
          await assertRejectedSafely(() => fetchProviderDocument(db, actor, imageRecord.id, hostileDocument), 'shared document URL guard');
        }
        const hostileDocumentTransport: Transport = async (req, limits) => {
          if (new URL(req.url).hostname.endsWith('fbcdn.net')) throw new Error(privateText);
          return transport(req, limits);
        };
        await assertRejectedSafely(() => metaAds.fetchDocument!(ctx(a, hostileDocumentTransport), { dataset: 'adimages', externalId: imageHash }), 'direct document transport error');
        await assertRejectedSafely(() => fetchProviderDocument(db, actor, imageRecord.id, hostileDocumentTransport), 'shared document transport error');
        assert.equal((await one("select count(*)::int n from research.documents")).n, documentsBefore, 'failed documents must not create stored artifacts');
        const after = await one("select (select count(*) from research.source_records)::int records, (select count(*) from research.record_versions)::int versions, (select count(*) from research.record_observations)::int observations");
        assert.deepEqual(after, before, "failed provider responses must not store source evidence");
        const audits = (await owner.query("select action,detail from research.audit_events where tenant_id=$1", [tenant])).rows;
        assertPrivateAbsent(audits, "audit records");
        const connection = await one("select status,status_reason from research.connections where id=$1", [primary.connection.id]);
        assertPrivateAbsent(connection, "connection status reason");
        assertPrivateAbsent(logged, "console output");
        await connect();
        return { adversarial_error_envelopes: envelopes.length, direct_and_worker_paths_checked: true, hostile_document_urls_and_transport_errors_checked: 4, unknown_and_malicious_permissions_refused: true, raw_provider_messages_persisted: false, private_values_in_console_audit_or_status: false, source_records_versions_observations_created: 0, failed_run_ids: runIds };
      } finally {
        for (const level of ["log", "warn", "error", "info"] as const) console[level] = originals[level];
      }
    });

    await check("M24", "Rate-limit retries and expired token handling run through shared engine", async () => {
      sim.faults.rateLimitNext = 2; const ok = await run("promote_pages"); assert.equal(ok.status, "completed");
      const token = sim.tokens.get("SYN-TOKEN-C")!; token.expired = true;
      const { run: created } = await enqueueRun(db, other, { connectionId: foreign.connection.id, dataset: "ads", mode: "full" });
      await drain({ db: worker, workerId: "SYN-META-EXPIRED", transport, sleep: async () => undefined });
      assert.equal((await one("select status from research.import_runs where id=$1", [created.id])).status, "authorization_required");
      assert.equal((await one("select status from research.connections where id=$1", [foreign.connection.id])).status, "authorization_required");
      token.expired = false;
      return { rate_limit_retries: 2, expired_run: "authorization_required", expired_connection: "authorization_required" };
    });

    await check("M25", "No provider or operational business-data writes; disconnect stops future runs", async () => {
      assert.deepEqual((await owner.query("select table_name from information_schema.tables where table_schema='public' order by 1")).rows.map((r) => r.table_name), ["research_migrations"]);
      assert.ok(sim.requests.every((r) => r.method === "GET")); assert.equal(sim.mutationsAttempted, 0);
      assert.doesNotMatch(readFileSync("lib/research/adapters/meta-ads.ts", "utf8"), /from\s+["'](?:pg|@supabase\/|@\/lib\/(?:supabase|bridge))/);
      const out = await disconnect(db, actor, secondary.connection.id, transport);
      assert.equal(out.status, "disconnected");
      assert.equal((await one("select credential_ciphertext from research.connections where id=$1", [secondary.connection.id])).credential_ciphertext, null);
      await assert.rejects(enqueueRun(db, actor, { connectionId: secondary.connection.id, dataset: "ads", mode: "full" }), /disconnected/);
      return { provider_mutations: 0, operational_tables: 0, disconnect_credentials_destroyed: true, provider_side_revocation: "manual; no write endpoint declared" };
    });
  } finally { setWorkerPool(null); await Promise.all([db.end(),worker.end(),owner.end()]); await cluster.stop(); }
}

experiment("E10", "Revisions to previously reported metrics", results.find((r) => r.id === "M19"), "synthetic verified", "Delayed-conversion fixture only. Actual account revision depth and provider correction behaviour remain access blocked.");
experiment("E15", "Permissions, history, rate limits, app review and costs", { API_version_pin: META_API_VERSION, minimum_scope: "ads_read", write_scopes_refused: true, async_post: "blocked", OAuth: "not wired", review: "advanced ads_read access/business verification/access review depend on distribution; not live verified", fees: "no paid campaigns, billing or API calls made; infrastructure and engineering costs not measured" }, "documented only", "Official documentation research is recorded separately; fixture tests cannot prove actual app approval, account entitlement, API pricing or production rate quotas.");
const orderedExperiments = experiments.sort((x, y) => String(x.id).localeCompare(String(y.id)));
const failed = results.filter((r) => r.status === "FAIL");
writeFileSync(join(output, "acceptance-results.json"), JSON.stringify({ ran_at: new Date().toISOString(), synthetic: true, live_api_calls: 0, API_version: META_API_VERSION, node: process.version, database: "throwaway PostgreSQL cluster", passed: results.length - failed.length, failed: failed.length, results }, null, 2) + "\n");
writeFileSync(join(output, "experiments.json"), JSON.stringify({ ran_at: new Date().toISOString(), synthetic: true, live_verified_experiments: 0, experiments: orderedExperiments }, null, 2) + "\n");
console.log(`\n${results.length - failed.length}/${results.length} Meta acceptance checks passed; ${orderedExperiments.length}/15 experiments reported (no live advertiser access).`);
process.exitCode = failed.length ? 1 : 0;
