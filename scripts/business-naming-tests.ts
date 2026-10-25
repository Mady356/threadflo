import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {businessNamingParts,itemBusinessCode,validNamingRule,type ItemNamingRule} from '../lib/threadflo/item-naming';
import {generateBusinessProductCode,getProductBarcodeValue,getSupplierMasterCode,getDesignerMasterCode} from '../lib/business-product-codes';
import {buildInternalItemCodePlan} from '../lib/worker-item-details';
import {createProductId,productCodesFromId} from '../lib/product-ids';
import {loadBusinessPeople} from '../lib/server/operational/people';
import {retailPurchaseFixture,id} from './retail-test-fixture';
import type {OperationalActor} from '../lib/server/operational/authz';

async function main(){
 const rule:ItemNamingRule={version:2,fields:['design','product'],separator:' :: ',supplierLabels:{},productLabels:{jacket:'Jacket'},colourLabels:{aubergine:'Aubergine'}};
 assert(validNamingRule(rule));assert(!validNamingRule({...rule,fields:['design','design']}));assert(!validNamingRule({...rule,separator:'\n'}));
 const parts=businessNamingParts(rule,{who:'Actual shop',product:'jacket',design:'J-24'});
 assert.equal(itemBusinessCode(rule,parts),'J-24 :: Jacket');
 const generated=generateBusinessProductCode({namingRule:rule,namingParts:parts});assert.equal(generated.code,'J-24 :: Jacket');
 assert(generateBusinessProductCode({namingRule:rule,namingParts:parts,existingProductCodes:[generated.code]}).duplicate);
 assert.equal(generateBusinessProductCode({namingRule:rule,namingParts:parts,currentCode:'ISSUED / वस्त्र / 01',manualOverride:'CHANGED'}).code,'ISSUED / वस्त्र / 01');
 assert.equal(generateBusinessProductCode({supplierCode:'NEW',categoryCode:'jacket',designNumber:'J-24'}).code,null,'No implicit legacy rule.');
 assert.equal(getSupplierMasterCode({name:'Rajesh Textiles',party_type:'supplier'}),'RT','No named supplier shortcut.');
 assert.equal(getDesignerMasterCode({name:'Aarav'}),'AA','No named designer shortcut.');
 const prototypeParts=businessNamingParts(rule,{product:'constructor',who:'constructor',design:'x'});assert.equal(prototypeParts.product,'constructor');
 const item={id:'item',item_name:'Jacket',category:'jacket',supplier_item_code:'J-24',supplier_name:'Actual supplier'} as Parameters<typeof buildInternalItemCodePlan>[0]['item'];
 assert.equal(buildInternalItemCodePlan({item,namingRule:rule,existingCodes:[]}).code,generated.code);
 assert.equal(getProductBarcodeValue({id:'id',business_product_code:'DISPLAY',barcode:'ISSUED-BARCODE'}),'ISSUED-BARCODE');
 const fresh=createProductId([],'any-shop','jacket');assert.match(fresh,/^[0-9a-f-]{36}$/);assert.notEqual(createProductId([],'any-shop','jacket'),fresh);assert.equal(productCodesFromId(fresh).palkiSku,null);

 const db=await retailPurchaseFixture();try{
  const before=(await db.query('select id,metadata,barcode,internal_code from products order by id')).rows;
  await db.exec(await readFile('supabase/migrations/079_business_naming_configuration.sql','utf8'));
  assert.equal((await db.query<{r:number}>('select save_item_naming_rule($1,$2,$3,0) r',[id(1),id(9),rule])).rows[0].r,1);
  assert.deepEqual((await db.query('select id,metadata,barcode,internal_code from products order by id')).rows,before,'Policy migration/save cannot rewrite issued identities.');
  const code=(await db.query<{r:string}>('select purchase_colour_code($1,$2,$3,$4) r',[id(1),id(4),'Actual shop',{category:'jacket',supplierCode:'J-24'}])).rows[0].r;assert.equal(code,generated.code,'JS and actual SQL policy agree.');
  await assert.rejects(db.query('select save_item_naming_rule($1,$2,$3,0)',[id(1),id(9),rule]),/revision_changed/);
  await assert.rejects(db.query('select save_item_naming_rule($1,$2,$3,1)',[id(80),id(9),rule]),/permission_denied/);
  for(const fields of [[],['who','who'],['unknown'],[null]])await assert.rejects(db.query('select save_item_naming_rule($1,$2,$3,1)',[id(1),id(9),{...rule,fields}]),/invalid_rule/);
  await db.exec('set role authenticated');await assert.rejects(db.query('select save_item_naming_rule($1,$2,$3,1)',[id(1),id(9),rule]),/permission denied/);await db.exec('reset role');
 }finally{await db.close();}

 const tables:Record<string,Record<string,unknown>[]>= {
  user_profiles:[{user_id:'actual-owner',business_id:'shop-a',full_name:'Actual Owner',role:'owner',created_at:'now'},{user_id:'actual-staff',business_id:'shop-a',full_name:'Actual Employee',role:'sales',created_at:'now'},{user_id:'foreign-owner',business_id:'shop-b',full_name:'Other Shop Owner',role:'owner',created_at:'now'}],
  person_profiles:[{id:'actual-person',linked_user_id:'actual-staff',business_group_id:'group-a',name:'Saved Employee',role_label:'sales',entity_id:'branch-a'},{id:'foreign-person',linked_user_id:'foreign-owner',business_group_id:'group-b',name:'Other Shop Owner',role_label:'owner'}],entity_access:[],
 };
 const mock={from(table:string){const filters:[string,unknown][]=[];let columns='*';const q={select(value:string){columns=value;return q;},eq(key:string,value:unknown){filters.push([key,value]);return q;},order(){return q;},limit(){return q;},then(resolve:(value:unknown)=>void){const data=tables[table].filter(row=>filters.every(([key,value])=>row[key]===value)).map(row=>Object.fromEntries(columns.split(',').map(key=>[key,row[key]])));return Promise.resolve({data,error:null}).then(resolve);}};return q;}} as unknown as Parameters<typeof loadBusinessPeople>[0];
 const actor:OperationalActor={businessId:'shop-a',businessGroupId:'group-a',userId:'actual-owner',role:'owner',isDemo:false};
 const owner=await loadBusinessPeople(mock,actor);assert.deepEqual(owner.users?.map(u=>u.name).sort(),['Actual Employee','Actual Owner']);assert.equal(owner.activeUserId,'actual-owner');
 const employee=await loadBusinessPeople(mock,{...actor,userId:'actual-staff',role:'sales'});assert.deepEqual(employee.users?.map(u=>u.name),['Actual Employee']);assert(employee.personProfiles?.every(p=>p.linked_user_id==='actual-staff'));
 assert(!JSON.stringify(owner).includes('Other Shop Owner'));assert(!JSON.stringify(owner).includes('u-owner'));
 console.log('PASS business naming: configurable parts/separator/labels, JS-SQL parity, tenant/role/revision isolation, issued-code snapshots, duplicate rejection, neutral UUIDs and actual business-scoped employee/owner names.');
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
