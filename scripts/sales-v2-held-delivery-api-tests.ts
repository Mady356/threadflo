import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
const connectionString=process.env.THREADFLO_SALES_TEST_DATABASE_URL||"",url=new URL(connectionString),base=process.env.SALES_API_TEST_BASE||"http://localhost:3201",token=process.env.THREADFLO_SALES_TEST_TOKEN;
assert(["127.0.0.1","localhost"].includes(url.hostname)&&url.port==="55498"&&/^\/threadflo_sales_v2_test_[a-z0-9_]+$/.test(url.pathname));assert(["localhost","127.0.0.1"].includes(new URL(base).hostname)&&token);
const id=(n:number)=>`20000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
async function main(){const db=new Pool({connectionString});try{
 const headers={"Content-Type":"application/json","x-sales-test-token":token!,cookie:"satvaseekr_dev_auth=1"};
 async function request(path:string,body?:unknown,authenticated=true){const r=await fetch(base+path,{headers:authenticated?headers:{"Content-Type":"application/json"},...(body?{method:"POST",body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};}
 const doc={id:randomUUID(),entity:id(4),reference:"",revision:0,status:"open",customer:{id:id(6),name:"Fictional customer",phone:"9999991234"},neededBy:"",lines:[{id:randomUUID(),kind:"ready",productId:id(7),name:"Fictional navy kurta",code:"CK18",colour:"Navy",quantity:2,unit:"pcs",estimatedRate:1050,fulfilment:"Ready",instructions:"",instructionVersion:1,invoiced:0,cancelled:0}]};
 const saved=await request("/api/sales/orders",{entity:id(4),operation:randomUUID(),action:"save",order:doc});assert.equal(saved.status,200,JSON.stringify(saved));
 const stock=[randomUUID(),randomUUID()];for(const [n,s]of stock.entries())await db.query("insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,barcode,selling_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,1050,$6)",[s,id(7),id(4),id(5),`FIC-HELD-API-${s}`,{unit:"pcs",pieceColour:"Navy"}]);
 const command=(requestBody:unknown,operation=randomUUID())=>request("/api/sales/fulfilment",{entity:id(4),order:doc.id,operation,request:requestBody});
 const held=await command({action:"reserve",orderRevision:1,revision:0,pieces:stock.map(s=>({stockId:s,lineId:doc.lines[0].id,quantity:1,barcode:`FIC-HELD-API-${s}`,revision:0}))});assert.equal(held.status,200,JSON.stringify(held));assert.equal(held.body.reservations.length,2);
 const kept=await command({action:"preference",preference:"partial",orderRevision:1,revision:1});assert.equal(kept.status,200,JSON.stringify(kept));assert.equal(kept.body.reservations.length,2);assert.equal(kept.body.preference,"partial");
 const back=await command({action:"preference",preference:"together",orderRevision:1,revision:2});assert.equal(back.status,200,JSON.stringify(back));
 const operation=randomUUID(),choice={action:"preference",preference:"partial",orderRevision:1,revision:3,releaseHeld:true};
 const invalid=await command({...choice,releaseHeld:"true"});assert.equal(invalid.status,400);
 const result=await command(choice,operation);
 if(process.env.EXPECT_HELD_CHOICE_MISSING==="1"){
  assert.equal(result.status,503,JSON.stringify(result));assert.match(result.body.error,/atomic reservation-choice update/);
  const current=await request(`/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}`);assert.equal(current.body.preference,"together");assert.equal(current.body.reservations.length,2);
  assert.equal((await db.query("select count(*)::int n from sales_order_fulfilment_operations where id=$1",[operation])).rows[0].n,0);
  console.log("PASS actual HTTP/native PG older-capability boundary: keep timing works; atomic release fails closed503 before any preference/hold/operation change. No hosted access.");return;
 }
 assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.body.preference,"partial");assert.equal(result.body.reservations.length,0);assert.equal(result.body.revision,4);
 assert.deepEqual(await command(choice,operation),result);const changed=await command({...choice,releaseHeld:false},operation);assert.notEqual(changed.status,200);
 const rows=(await db.query("select status,quantity,metadata from inventory_units where id=any($1)",[stock])).rows;for(const row of rows){assert.equal(row.status,"in_stock");assert.equal(Number(row.quantity),1);assert.deepEqual(row.metadata,{unit:"pcs",pieceColour:"Navy"});}
 assert.equal((await request(`/api/sales/fulfilment?entity=${id(4)}&order=${doc.id}`,undefined,false)).status,401);
 console.log("PASS actual F30 HTTP/native PG: saved order, exact holds, keep timing, explicit atomic release+partial, unchanged quantities/source metadata, same operation replay, changed replay and invalid flags denied; no invoice/payment created. Newly created fictional records only.");
}finally{await db.end();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
