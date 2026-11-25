import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {salesV2FinancialFixture,id} from './sales-v2-financial-fixture';
import {saleTax,voucherTotalsFromTax} from '../lib/tax/sales';
import type {TaxProfile} from '../lib/tax/classification';
import type {VoucherDocument} from '../lib/threadflo/voucher-config';
async function main(){const db=await salesV2FinancialFixture();try{
 const profile:TaxProfile={id:id(9901),effectiveFrom:'2017-07-01',status:'approved',hsn:'620442',description:'Reviewed woven cotton garment',category:'dress',form:'finished garment',construction:'woven',fibre:'cotton',rule:'apparel',treatment:'standard',source:'manual',reference:'Fictional review',evidence:'Fixture only'};
 await db.query('select append_item_tax_profile($1,$2,$3,null)',[id(2),id(6),profile]);
 await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata,barcode) values($1,$2,5,$3,$4,'in_stock',$5,'FIC-VARIANT')",[id(9902),id(6),id(3),id(5),{pieceColour:'Navy',pieceSize:'M',unit:'pcs'}]);
 const counts=async()=> (await db.query<any>('select (select count(*) from sales_visits)::int visits,(select count(*) from sale_entries)::int invoices,(select count(*) from sales_receipts)::int receipts,(select count(*) from inventory_movements)::int movements,(select quantity from inventory_units where id=$1) quantity',[id(9902)])).rows[0];
 const doc:VoucherDocument={id:randomUUID(),form:'si',h:{date:'2026-11-10',seller_gstin:'27AAACF1234A1Z3',tax_inclusive:true,supply_mode:'pickup',company_entity_id:id(3),godown:id(5),party:id(200)},conf:{},history:[],lines:[{id:randomUUID(),pid:id(6),name:'Actual kurta',code:'FIC',qty:1,unit:'pcs',rate:1050,stockId:id(9902),pieceColour:'Navy',requestedColour:'Navy',requestedSize:'L',handover:'Take now',tax_profile:JSON.stringify(profile)}]};
 doc.taxSnapshot=saleTax(doc).snapshot!;assert(doc.taxSnapshot);const totals=voucherTotalsFromTax(doc,doc.taxSnapshot),event=randomUUID(),visit={id:doc.id,status:'active',revision:0,document:doc};
 const invoke=()=>db.query<any>("select sales_visit_command($1,$2,$3,$4,0,$5,'confirm',$6,$7,$8,true) result",[id(1),id(2),id(9),doc.id,event,visit,{requestHash:event,payments:[{id:event,mode:'UPI',amount:totals.net}]},{...totals,lines:totals.lines.map((l,i)=>({...l,settledAmount:l.amount+(i===0?totals.round:0)}))}]);
 const before=await counts();await assert.rejects(invoke(),/selected_stock_variant_changed/);assert.deepEqual(await counts(),before,'Variant mismatch rolls back invoice, receipt, stock and visit atomically');
 doc.lines[0].requestedSize='M';doc.lines[0].unit='m';await assert.rejects(invoke(),/selected_stock_unit_changed/);assert.deepEqual(await counts(),before);
 doc.lines[0].unit='pcs';const first=(await invoke()).rows[0].result;assert.equal(Number((await counts()).quantity),4);
 await db.query("update inventory_units set metadata=metadata||'{\"pieceSize\":\"L\"}' where id=$1",[id(9902)]);
 assert.deepEqual((await invoke()).rows[0].result,first,'Committed replay uses the original immutable result, not current catalogue variants');
 assert.equal(Number((await counts()).quantity),4,'Replay does not sell twice');
 for(const role of ['anon','authenticated','service_role'])assert.equal((await db.query<any>("select has_function_privilege($1,'public.sales_visit_before_v2_variants(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 console.log('PASS exact-variant checkout: size/unit mismatch atomic rollback, successful exact stock issue, immutable replay after metadata changes, no duplicate sale and private legacy boundary revoked.');
}finally{await db.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
