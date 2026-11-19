import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {retailPurchaseFixture,addRetailSalesFixture,id} from './retail-test-fixture';
import {applyProduction,type Stock} from '../lib/production/workspace';
import {calculate,type VoucherDocument} from '../lib/threadflo/voucher-config';
import {hashPayload} from '../lib/server/operational/authz';
import {purchaseIntent,saleableUnit} from '../lib/threadflo/retail-workflow';
import {transferEffects,type Transfer} from '../lib/production/transfers';
async function main(){
 const db=await retailPurchaseFixture();try{
  await addRetailSalesFixture(db);
  await db.exec(`create table operational_idempotency_keys(business_id uuid,operation text,idempotency_key text,request_hash text,status text,response_snapshot jsonb,updated_at timestamptz default now(),primary key(business_id,operation,idempotency_key));alter table inventory_movements add column id uuid,add column from_entity_id uuid,add column created_at timestamptz;`);
  const migration=await readFile('supabase/migrations/033_production_workspace.sql','utf8'),start=migration.indexOf('create or replace function public.commit_production_workspace('),end=migration.indexOf('revoke all on function public.commit_production_workspace',start);
  await db.exec(migration.slice(start,end));
  const doc:VoucherDocument={id:randomUUID(),form:'pe',h:{item_identity_version:3,party:id(4),supplier_name:'Fixture',company_entity_id:id(3),godown:id(5),bill_no:'MOVE-ONLY',date:'2026-10-01',physical_receipt_confirmed:true},conf:{},history:[],lines:[{id:randomUUID(),pid:'',name:'Serial garment',code:'Fixture/MOVE',supplierCode:'MOVE',category:'saree',qty:1,unit:'pcs',rate:100,gst:0}]};doc.h.retailRequestHash=hashPayload(purchaseIntent(doc));const t=calculate(doc,false);const receipt=(await db.query<any>('select share_post_purchase($1,$2,$3,$4,$5,true) r',[id(1),id(2),id(9),doc,{...t,tax:0}])).rows[0].r;
  const source=(await db.query<any>("select * from inventory_units where metadata->>'purchaseId'=$1",[receipt.purchaseId])).rows[0];
  await db.query('insert into inventory_locations values($1,$2,$3)',[id(7),id(3),'store']);
  const stock:Stock={...source,quantity:Number(source.quantity),cost_price:Number(source.cost_price)},operation=randomUUID();
  const effect=applyProduction(null,{id:randomUUID(),revision:0,operationId:operation,action:'move',payload:{from:id(5),to:id(7),lines:[{stockId:stock.id,quantity:1}],reason:'Fictional transfer'}},{now:new Date().toISOString(),actor:id(9),role:'owner',stocks:[stock],products:[{id:stock.product_id,title:'Serial garment'}],locations:[id(5),id(7)],locationEntities:{[id(5)]:id(3),[id(7)]:id(3)},workers:[]},randomUUID);
  const commit=(op=operation)=>db.query<any>('select commit_production_workspace($1,$2,$3,$4,null,0,$5,$6,$7) r',[id(1),id(2),id(9),id(3),op,hashPayload(effect),effect]);
  const moved=await commit();assert.deepEqual((await commit()).rows,moved.rows);
  const current=(await db.query<any>('select * from inventory_units where barcode=$1 and quantity>0',[source.barcode])).rows;assert.equal(current.length,1);assert.equal(current[0].location_id,id(7));assert.equal(current[0].metadata.physicalIdentityVersion,1);assert.equal(current[0].metadata.pieceColour,'');assert(saleableUnit(current[0]));
  assert.equal(Number((await db.query<any>('select quantity from inventory_units where id=$1',[source.id])).rows[0].quantity),0,'Original identity remains as ledger evidence.');
  await assert.rejects(commit(randomUUID()),/stock_revision_conflict/);
  assert(!saleableUnit({...current[0],metadata:{...current[0].metadata,condition:'awaiting_details'}}));assert(!saleableUnit({...current[0],metadata:{...current[0].metadata,reservation:id(8)}}));
  for(const migration of ['048_production_committed_response','097_godown_transfer_lifecycle'])await db.exec(await readFile(`supabase/migrations/${migration}.sql`,'utf8'));
  const readPiece=async()=>(await db.query<any>('select * from inventory_units where barcode=$1 and quantity>0',[source.barcode])).rows.map(row=>({...row,quantity:Number(row.quantity),cost_price:Number(row.cost_price)})) as Stock[];
  const transfer:Transfer={id:randomUUID(),entity:id(3),reference:'TR-SERIAL',revision:0,status:'draft',from:id(7),to:id(5),date:'2026-11-18',createdBy:id(9),createdAt:'',updatedAt:'',lines:[{id:randomUUID(),stockId:current[0].id,productId:source.product_id,name:'Serial garment',code:'Fixture/MOVE',unit:'pcs',quantity:1,received:0}]};
  const dispatchOperation=randomUUID(),dispatch=transferEffects(null,transfer,'dispatch',[],await readPiece(),id(9),dispatchOperation,new Date().toISOString(),randomUUID);
  const writeTransfer=async(document:Transfer,effect:unknown,revision:number,operation:string,hash=hashPayload({document,effect}))=>(await db.query<any>('select commit_godown_transfer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r',[id(1),id(2),id(3),id(9),document.id,revision,operation,hash,document,effect])).rows[0].r;
  const dispatched=await writeTransfer(dispatch.document,dispatch.effect,0,dispatchOperation);assert.deepEqual(await writeTransfer(dispatch.document,dispatch.effect,0,dispatchOperation),dispatched);
  const inTransit=await readPiece();assert.equal(inTransit.length,1,'Unique live-piece barcode index stays satisfied');assert.equal(inTransit[0].status,'in_transit');assert(!saleableUnit(inTransit[0]));
  const arrivalOperation=randomUUID(),arrival=transferEffects(dispatched.document,dispatched.document,'arrive',[{id:transfer.lines[0].id,quantity:1}],inTransit,id(9),arrivalOperation,new Date().toISOString(),randomUUID);
  const arrived=await writeTransfer(arrival.document,arrival.effect,1,arrivalOperation);assert.deepEqual(await writeTransfer(arrival.document,arrival.effect,1,arrivalOperation),arrived);
  const received=await readPiece();assert.equal(received.length,1);assert.equal(received[0].location_id,id(5));assert.equal(received[0].barcode,source.barcode);assert.equal(received[0].cost_price,Number(source.cost_price));assert(saleableUnit(received[0]));
  console.log('PASS received physical piece through existing Production and prospective dispatch/arrival: real immutable-piece trigger and unique live-barcode index, one active copy, no availability in transit, same barcode/cost/colour, arrival replay and held/reserved protection.');
 }finally{await db.close();}
}
void main().catch(e=>{console.error(e);process.exitCode=1;});
