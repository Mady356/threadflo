import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {salesV2FinancialFixture,id} from "./sales-v2-financial-fixture";
import {emptyOrderWorkFilters,validOrderWorkFilters,orderWorkSummary,type OrderWorkFilters} from "../lib/threadflo/sales-order-worklist";
import type {SalesOrder} from "../lib/threadflo/sales-order";
async function main(){
 const db=await salesV2FinancialFixture();
 try {
  assert(validOrderWorkFilters(emptyOrderWorkFilters));
  for(const f of [{...emptyOrderWorkFilters,sort:"malicious"},{...emptyOrderWorkFilters,work:["production","production"]},{...emptyOrderWorkFilters,from:"2026-02-30"},{...emptyOrderWorkFilters,from:"2026-11-20",to:"2026-11-01"}])assert(!validOrderWorkFilters(f));
  const create=async(n:number,fulfilment="Later",quantity=1,extra:Record<string,unknown>={})=>{
   const doc={id:id(6000+n),entity:id(3),revision:0,customer:{id:id(200)},neededBy:n%2?"2026-12-10":"2026-12-01",lines:[{id:id(7000+n),kind:fulfilment==="Ready"?"ready":"custom",productId:fulfilment==="Ready"?id(6):undefined,name:"Fictional garment",code:"REF",colour:"Navy",size:"M",quantity,unit:"pcs",estimatedRate:1050,fulfilment,instructions:"",...extra}]};
   const saved=(await db.query<any>("select sales_order_command($1,$2,$3,$4,$5,'save',$6) result",[id(1),id(2),id(9),id(3),randomUUID(),doc])).rows[0].result.order;
   await db.query("update sales_orders set created_at='2026-11-01T00:00:00Z'::timestamptz+($2::int||' hours')::interval where id=$1",[doc.id,n]);
   return saved as SalesOrder;
  };
  const list=async(filters:OrderWorkFilters=emptyOrderWorkFilters,q="",offset=0)=> (await db.query<any>("select sales_v2_order_worklist($1,$2,$3,$4,$5,$6,$7) result",[id(1),id(2),id(3),id(9),q,filters,offset])).rows[0].result;
  for(let n=1;n<=45;n++)await create(n);
  const make=await create(46,"Make",10),purchase=await create(47,"Source",2),ready=await create(48,"Ready",2);
  let page=await list();assert.equal(page.orders.length,40);assert.equal(page.next,40);assert.equal(page.total,48);assert.equal(page.orders[0].id,ready.id);
  const second=await list(emptyOrderWorkFilters,"",40);assert.equal(second.orders.length,8);assert.equal(second.next,null);assert(!second.orders.some((o:SalesOrder)=>page.orders.some((p:SalesOrder)=>p.id===o.id)));
  // The matching source is beyond the first page under oldest sort. Filter first.
  page=await list({...emptyOrderWorkFilters,work:["production"],sort:"oldest"});assert.equal(page.orders.length,1);assert.equal(page.orders[0].id,make.id);assert.equal(page.summaries[make.id].needsProduction,10);
  await db.query("select plan_production_lines($1,$2,$3,$4,$5,'Fictional worklist plan','Manufacturing','',$6)",[id(1),id(2),id(3),id(9),randomUUID(),JSON.stringify([{orderId:make.id,lineId:make.lines[0].id,revision:make.revision,quantity:6}])]);
  page=await list({...emptyOrderWorkFilters,work:["production"]});assert.equal(page.summaries[make.id].planned,6);assert.equal(page.summaries[make.id].unplanned,4);assert.equal(orderWorkSummary(make,page.summaries[make.id],true),"10 needed · 6 planned · 4 unplanned");
  assert.equal((await list({...emptyOrderWorkFilters,work:["purchase"]})).orders[0].id,purchase.id);
  assert.equal((await list(emptyOrderWorkFilters,"' OR 1=1 --")).orders.length,0);
  assert.equal((await list(emptyOrderWorkFilters,"%")).orders.length,0,"Search is literal, never a wildcard");
  await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata) values($1,$2,2,$3,$4,'in_stock',$5)",[id(8000),id(6),id(3),id(5),{pieceColour:"Navy",pieceSize:"M",unit:"pcs"}]);
  page=await list({...emptyOrderWorkFilters,work:["ready"]});assert.equal(page.orders.length,1);assert.equal(page.orders[0].id,ready.id);assert.equal(page.summaries[ready.id].readyToInvoice,true);
  assert.equal(orderWorkSummary(ready,page.summaries[ready.id]),"2 pieces · ready to invoice");
  const overlap=await create(49,"Ready",2);
  const revised={...overlap,lines:[...overlap.lines,{...overlap.lines[0],id:id(8049),quantity:1}]};
  // Fixture changes a source directly to test a read boundary; no command is
  // inferred to support changing an invoice or posting stock.
  await db.query("update sales_orders set document=$2 where id=$1",[overlap.id,revised]);
  page=await list();assert.equal(page.summaries[overlap.id].readyToInvoice,false,"One pool cannot satisfy two lines twice");
  const wrongSize=await create(50,"Ready",1,{size:"L"});page=await list();assert.equal(page.summaries[wrongSize.id].readyToInvoice,false);
  const wrongUnit=await create(51,"Ready",1,{unit:"m"});page=await list();assert.equal(page.summaries[wrongUnit.id].readyToInvoice,false,"Pieces are not metres");
  await db.query("insert into inventory_locations values($1,$2,'store')",[id(8001),id(3)]);
  await db.query("update inventory_units set quantity=1 where id=$1",[id(8000)]);
  await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,metadata) values($1,$2,1,$3,$4,'in_stock',$5)",[id(8002),id(6),id(3),id(8001),{pieceColour:"Navy",pieceSize:"M",unit:"pcs"}]);
  page=await list();assert.equal(page.summaries[ready.id].readyToInvoice,false,"Together cannot pool godowns into one invoice");
  await db.query("update sales_orders set delivery_preference='partial' where id=$1",[ready.id]);page=await list();assert.equal(page.summaries[ready.id].readyToInvoice,true,"Explicit partial preference can invoice a local eligible piece");
  // Returned QC/customer-owned/WIP stock is not made ready by its label.
  await db.query("update inventory_units set metadata=metadata||'{\"condition\":\"qc_hold\"}' where id=$1",[id(8000)]);
  await db.query("update inventory_units set metadata=metadata||'{\"ownership\":\"customer\"}' where id=$1",[id(8002)]);
  page=await list();assert.equal(page.summaries[ready.id].readyToInvoice,false);
  const old=(await list({...emptyOrderWorkFilters,sort:"oldest"})).orders[0];assert.equal(old.id,id(6001));
  const due=(await list({...emptyOrderWorkFilters,sort:"due"})).orders;assert(due.slice(0,10).every((o:SalesOrder)=>o.neededBy==="2026-12-01"));
  const range=await list({...emptyOrderWorkFilters,from:"2026-11-02",to:"2026-11-02"});assert(range.orders.length>0);assert(range.orders.length<48);
  const before=(await db.query<any>("select (select count(*) from sales_visit_events)::int receipts,(select count(*) from inventory_movements)::int stock,(select count(*) from sales_orders)::int orders")).rows[0];
  await list({...emptyOrderWorkFilters,customer:"Meera"});
  assert.deepEqual((await db.query<any>("select (select count(*) from sales_visit_events)::int receipts,(select count(*) from inventory_movements)::int stock,(select count(*) from sales_orders)::int orders")).rows[0],before,"Reading/sorting/filtering never writes");
  await assert.rejects(db.query("select sales_v2_order_worklist($1,$2,$3,$4)",[id(1),id(2),id(3),id(9999)]),/scope_denied/);
  await assert.rejects(db.query("select sales_v2_order_worklist($1,$2,$3,$4)",[id(9999),id(2),id(3),id(9)]),/scope_denied/);
  await assert.rejects(db.query("select sales_v2_order_worklist($1,$2,$3,$4,'',$5)",[id(1),id(2),id(3),id(9),{work:["invalid"]}]),/invalid_order_worklist/);
  for(const role of ["anon","authenticated"]){await db.exec(`set role ${role}`);await assert.rejects(list(),/permission denied/);await db.exec("reset role");}
  console.log("PASS Sales worklist SQL: filtering before paging, 40/remaining pages, literal search, creation/due/customer order, date range, single-use inventory pools, exact variant/unit/QC/customer ownership, one godown versus explicit partial, scope/default-deny and no write-side effects.");
 }finally{await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
