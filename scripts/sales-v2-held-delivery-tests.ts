import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {salesV2FinancialFixture,id} from "./sales-v2-financial-fixture";
async function main(){const db=await salesV2FinancialFixture();try{
 const order=(await db.query<any>("select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",[id(1),id(2),id(9),id(3),randomUUID(),{id:randomUUID(),entity:id(3),revision:0,customer:{id:id(200)},neededBy:"",lines:[{id:randomUUID(),kind:"ready",productId:id(6),name:"Fictional original item",code:"CK18",colour:"Navy",quantity:2,unit:"pcs",estimatedRate:1050,fulfilment:"Ready",instructions:""}]}])).rows[0].result.order;
 const stock=[randomUUID(),randomUUID()],metadata={unit:"pcs",pieceColour:"Navy",originalReceipt:"FICTIONAL-LOCAL-ONLY"};
 for(const [n,s]of stock.entries())await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,1050,$6)",[s,id(6),id(3),id(5),`FIC-HELD-${n}`,metadata]);
 const command=async(request:any,operation=randomUUID(),actor=id(9))=>(await db.query<any>("select sales_v2_fulfilment_command($1,$2,$3,$4,$5,$6,$7) result",[id(1),id(2),id(3),actor,order.id,operation,{orderRevision:order.revision,...request}])).rows[0].result;
 const held=await command({action:"reserve",revision:0,pieces:stock.map((s,n)=>({stockId:s,lineId:order.lines[0].id,quantity:1,barcode:`FIC-HELD-${n}`,revision:0}))});assert.equal(held.reservations.length,2);
 const keep=await command({action:"preference",preference:"partial",revision:1});assert.equal(keep.preference,"partial");assert.equal(keep.reservations.length,2,"Changing timing alone never releases stock");
 await command({action:"preference",preference:"together",revision:2});
 const request={action:"preference",preference:"partial",revision:3,releaseHeld:true},operation=randomUUID();
 await assert.rejects(command({...request,revision:1}),/order_revision_changed/);
 await assert.rejects(command({...request,preference:"together"}),/invalid_delivery_release_choice/);
 await assert.rejects(command({...request,releaseHeld:"true"}),/invalid_delivery_release_choice/);
 // Force a late second-row failure after the first attempted release: the
 // function's transaction must roll the first release and preference back too.
 await db.query("update inventory_units set metadata=metadata||'{\"reservation\":\"FICTIONAL-CONFLICT\"}' where id=$1",[[...stock].sort()[1]]);
 await assert.rejects(command(request,operation),/held_piece_changed/);
 assert.equal((await db.query<any>("select count(*)::int n from inventory_units where id=any($1) and status='reserved'",[stock])).rows[0].n,2);
 assert.equal((await db.query<any>("select delivery_preference from sales_orders where id=$1",[order.id])).rows[0].delivery_preference,"together");
 assert.equal((await db.query<any>("select count(*)::int n from sales_order_fulfilment_operations where id=$1",[operation])).rows[0].n,0);
 await db.query("update inventory_units set metadata=metadata||jsonb_build_object('reservation','SO:'||$2::text) where id=$1",[[...stock].sort()[1],order.id]);
 const released=await command(request,operation);assert.equal(released.preference,"partial");assert.equal(released.reservations.length,0);assert.equal(released.revision,4);
 assert.deepEqual(await command(request,operation),released,"The same atomic choice is replayed without releasing twice");
 await assert.rejects(command({...request,releaseHeld:false},operation),/operation_payload_changed/);
 for(const row of (await db.query<any>("select quantity,status,metadata from inventory_units where id=any($1)",[stock])).rows){assert.equal(Number(row.quantity),1);assert.equal(row.status,"in_stock");assert.deepEqual(row.metadata,metadata);}
 assert.equal((await db.query<any>("select count(*)::int n from sales_receipts")).rows[0].n,0);
 assert.equal((await db.query<any>("select count(*)::int n from accounting_transactions")).rows[0].n,0);
 assert.equal((await db.query<any>("select count(*)::int n from inventory_movements")).rows[0].n,0);
 for(const role of ["anon","authenticated"])assert.equal((await db.query<any>("select has_function_privilege($1,'sales_v2_held_delivery_choice_version()','execute') allowed",[role])).rows[0].allowed,false);
 assert.equal((await db.query<any>("select prosecdef from pg_proc where oid='sales_v2_held_delivery_choice_version()'::regprocedure")).rows[0].prosecdef,false);
 await assert.rejects(command({...request,revision:4},randomUUID(),randomUUID()),/scope|denied/);
 console.log("PASS native F30 transaction: keeping holds changes timing only; explicit release+partial is atomic; second-piece conflict rolls back the first release/preference/operation; stale/changed replay/role denied; exact original metadata/quantities restored, no invoice, receipt, cash or stock-movement event; existing scope and default-deny boundary retained.");
}finally{await db.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
