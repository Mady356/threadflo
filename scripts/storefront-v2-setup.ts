/** Explicit synthetic storefront approvals/evidence, never a hosted grant. */
import { readFile } from "node:fs/promises";
import type { Pool } from "pg";
import { labSites, labMerchantEvidence } from "../lib/storefront-lab/fixtures";
import { owner, entity, otherEntity } from "./order-operations-fixture";
import type { EvidenceRecord, StorefrontTarget } from "../lib/intelligence/storefront-v2/types";
export async function seedGeneralStorefront(db: Pool) {
  await db.query(await readFile(new URL("./storefront-v2-fixtures.sql",import.meta.url),"utf8"));
  await db.query(await readFile(new URL("./storefront-v2-model-ledger.sql",import.meta.url),"utf8"));
  const origin=process.env.THREADFLO_STOREFRONT_ORIGIN||"http://localhost:3198";
  if(!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))throw new Error("Synthetic storefront origin must be explicit loopback.");
  for(const entityId of [entity,otherEntity])for(const site of labSites){
    const target:StorefrontTarget={id:site.id,name:site.name,origin,startUrl:new URL(site.startPath,origin).href,allowedPathPrefixes:[`/storefront-lab/${site.id}/`],kind:"controlled_test",approval:{id:`synthetic:${owner.businessId}:${entityId}:${site.id}`,expiresAt:new Date(Date.now()+7*86400000).toISOString(),allowedBusinessId:owner.businessId},robotsPolicy:"allowed"};
    const facts:EvidenceRecord[]=labMerchantEvidence.filter(f=>f.siteId===site.id).map(f=>({id:`${f.sourceId}:${f.field}:${f.variantLabel}`,url:new URL(`/storefront-lab/${site.id}${f.productPath}`,origin).href,pageVersion:"synthetic-merchant-record-v1",kind:"internal_record",text:`Merchant-confirmed ${f.field} for ${f.variantLabel}: ${JSON.stringify(f.value)} ${("unit" in f ? f.unit : undefined)||""}`,observedAt:new Date().toISOString(),recordedAt:f.recordedAt,validUntil:f.validUntil,verified:true,variantLabel:f.variantLabel,field:f.field,value:f.value,unit:("unit" in f ? f.unit : undefined)}));
    await db.query("insert into storefront_fixture.general_targets(business_id,entity_id,id,target,internal_evidence) values($1,$2,$3,$4,$5) on conflict do nothing",[owner.businessId,entityId,site.id,JSON.stringify(target),JSON.stringify(facts)]);
  }
}
