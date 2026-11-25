import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
const database=process.env.THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL||"",url=new URL(database),base="http://127.0.0.1:3210",entity="20000000-0000-4000-8000-000000000004";
assert(["127.0.0.1","localhost"].includes(url.hostname)&&url.port==="55498"&&url.pathname==="/threadflo_production_fixture_sales_bridge_f01");
async function main(){const db=new Pool({connectionString:database});try{
 const flow=JSON.parse(await readFile("/private/tmp/threadflo-sales-v2-qa/production-bridge/actual-flow.json","utf8"));assert.equal(flow.database,url.pathname);
 const headers={"content-type":"application/json","x-sales-test-token":process.env.THREADFLO_SALES_TEST_TOKEN||"","x-production-test-token":process.env.THREADFLO_PRODUCTION_TEST_TOKEN||"",cookie:"satvaseekr_dev_auth=1"};assert(headers["x-sales-test-token"]&&headers["x-production-test-token"]);
 async function http(path:string,body?:unknown){const r=await fetch(base+path,{headers,...(body?{method:"POST",body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};}
 const stats=async()=>(await db.query("select (select count(*) from production_jobs)::int jobs,(select count(*) from job_issue_slips)::int issues,(select count(*) from job_receive_records)::int receipts,(select count(*) from inventory_units)::int identities,(select count(*) from inventory_movements)::int moves,(select count(*) from sale_entries)::int invoices,(select sum(amount) from sales_receipts) money,(select sum(quantity) from inventory_units where status='sold') sold")).rows[0],before=await stats();
 for(const key of ["plan","job-draft","job-issue","job-receive-partial","job-receive-final"]){const original=flow.requests[key],r=await http(original.path,original.body);assert.equal(r.status,200,JSON.stringify({key,...r}));}
 assert.deepEqual(await stats(),before,"Original plan/JI/JR replay after both invoices must not move stock, mint serials or collect again");
 const changed=structuredClone(flow.requests["job-issue"].body);changed.command.payload={note:"Different payload, same committed operation"};assert.equal((await http("/api/production/workspace",changed)).status,409);
 const stale=structuredClone(flow.requests["job-receive-final"].body);stale.operation=randomUUID();stale.commands[0].operationId=randomUUID();stale.commands[0].revision=1;assert.equal((await http("/api/production/receive-batch",stale)).status,409);
 assert.equal((await http(`/api/production/orders?entity=${randomUUID()}`)).status,403);assert.equal((await http(`/api/sales/fulfilment?entity=${randomUUID()}&order=${flow.results.completedProduction.orders[0].id}`)).status,403);
 const foreign=structuredClone(flow.requests["job-issue"].body);foreign.entity=randomUUID();assert.equal((await http("/api/production/workspace",foreign)).status,403);
 assert.deepEqual(await stats(),before,"Changed-payload/stale/foreign commands must have zero stock, document and money side effects");
 console.log("PASS actual HTTP/native two-SO bridge replay after invoicing: exact original PRD/JI/both JR replay once; changed payload409,stale receipt409,foreign Production/Sales403; unchanged jobs/receipts/stock identities/movements/invoices/money.");
 }finally{await db.end();}}
void main().catch(error=>{console.error(error);process.exitCode=1;});
