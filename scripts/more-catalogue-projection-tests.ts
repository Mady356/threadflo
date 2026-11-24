/** Opt-in canonical database verification: defaults must not inherit stock overrides. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {passportLocalDB} from '../lib/server/passport-database';
import {catalogueContext} from '../lib/server/item-master-catalogue';
import type {OperationalActor} from '../lib/server/operational/authz';
async function main(){
  const parsed=new URL(process.env.THREADFLO_PASSPORT_TEST_DATABASE_URL||'');
  assert.equal(parsed.pathname,'/threadflo_passport_test_more_parity');
  assert(['localhost','127.0.0.1'].includes(parsed.hostname));
  const db=passportLocalDB();assert(db);
  const business=randomUUID(),group=randomUUID(),entity=randomUUID(),other=randomUUID(),actorId=randomUUID(),location=randomUUID(),parent=randomUUID(),m=randomUUID(),l=randomUUID(),outside=randomUUID(),stock=randomUUID(),operation=randomUUID();
  try{
    await db.query('insert into businesses(id,name) values($1,$2)',[business,'Isolated catalogue parity fixture']);
    await db.query('insert into business_groups(id,name,auth_business_id,is_demo) values($1,$2,$3,false)',[group,'Isolated catalogue parity fixture',business]);
    for(const branch of [entity,other])await db.query('insert into company_entities(id,business_group_id,name) values($1,$2,$3)',[branch,group,'Fictional branch']);
    await db.query("insert into inventory_locations(id,business_group_id,company_entity_id,name,location_type) values($1,$2,$3,'Fixture godown','godown')",[location,group,entity]);
    for(const [id,code,defaultPrice,price,branch] of [[parent,'CK',null,null,entity],[m,'CK-M',1050,999,entity],[l,'CK-L',null,1150,entity],[outside,'OTHER',9999,null,other]] as const){
      await db.query("insert into products(id,sku,title,category,status,business_group_id,current_entity_id,parent_product_id,price,metadata) values($1,$2,$3,'Fixture','active',$4,$5,$6,$7,$8)",[id,id,code,group,branch,id===parent?null:parent,price,{business_product_code:code,unit:'pcs',...(defaultPrice===null?{}:{gst_inclusive_retail_rate:defaultPrice})}]);
    }
    await db.query("insert into inventory_units(id,product_id,sku,quantity,status,company_entity_id,location_id,selling_price,metadata) values($1,$2,$3,1,'in_stock',$4,$5,900,'{\"unit\":\"pcs\"}')",[stock,m,stock,entity,location]);
    await db.query('insert into catalogue_operations(business_id,operation_id,actor_id,product_id,request,result) values($1,$2,$3,$4,$5,$6)',[business,operation,actorId,m,{action:'price'},{before:1000,after:1050}]);
    const actor:OperationalActor={userId:actorId,businessId:business,businessGroupId:group,role:'owner',isDemo:false};
    const before=(await db.query('select quantity,selling_price,barcode,metadata from inventory_units where id=$1',[stock])).rows;
    const selected=await catalogueContext(actor,m);
    assert.equal(selected.price.amount,900,'Existing piece rate remains the current stock override');
    assert.equal(selected.defaultPrice,1050,'Default comes from persisted product metadata, never the piece rate');
    assert.equal(selected.price.editable,false,'Default projection does not relax stock pricing protection');
    const family=await catalogueContext(actor,parent);
    assert.equal(family.variants.find(row=>row.id===m)?.defaultPrice,1050);
    assert.equal(family.variants.find(row=>row.id===l)?.defaultPrice,1150,'PostgreSQL numeric product-price fallback remains numeric');
    assert(!family.variants.some(row=>row.id===outside),'A linked ID in another branch is excluded');
    assert.equal(family.defaultPrice,null,'An absent persisted default is unset, never zero');
    assert.equal(family.defaultHistory?.find(row=>row.id===operation)?.productId,m,'History retains the exact linked product identity');
    assert.equal(family.defaultHistory?.find(row=>row.id===operation)?.after,1050);
    await assert.rejects(()=>catalogueContext({...actor,role:'sales'},m),/denied/i);
    assert.deepEqual((await db.query('select quantity,selling_price,barcode,metadata from inventory_units where id=$1',[stock])).rows,before,'All catalogue projections leave existing pieces untouched');
    console.log('PASS More canonical catalogue projections: persisted defaults versus stock overrides; numeric fallback; explicit family/branch scope; exact family price history; role fence; no stock or price mutation.');
  }finally{await db.end();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
