import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {salesV2FinancialFixture,id} from './sales-v2-financial-fixture';
async function main(){const db=await salesV2FinancialFixture();try{
 const seed=async(n:number,state:string|null='parked',actor=id(9),status='active')=>{
  const document={id:id(n),revision:1,status,document:{id:id(n),form:'si',h:{company_entity_id:id(3),godown:id(5),customer_name:'Meera Textiles',...(state?{draft_state:state}:{})},lines:[{id:id(n+1000),qty:2,rate:1050,unit:'pcs'}]},updatedAt:'2026-11-20T05:45:00Z'};
  await db.query("insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,revision,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8,1,'2026-11-20T05:45:00Z'::timestamptz+($9::int||' minutes')::interval)",[id(n),id(1),id(2),id(3),id(5),actor,document,status,n]);
 };
 for(let n=3000;n<3031;n++)await seed(n);
 await seed(3031,null);await seed(3032,'active');await seed(3033,'parked',id(10));await seed(3034,'parked',id(9),'confirmed');
 await db.query("insert into user_profiles values($1,$2,'owner')",[id(10),id(1)]);
 const read=async(q='',offset=0,discarded=false,exclude:string|null=null,counts=false,retained:string[]=[])=> (await db.query<any>('select sales_v2_draft_worklist($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result',[id(1),id(2),id(3),id(9),q,offset,discarded,exclude,counts,JSON.stringify(retained)])).rows[0].result;
 const first=await read();assert.equal(first.count,32);assert.equal(first.drafts.length,25);assert.equal(first.next,25);assert(!first.drafts.some((r:any)=>[id(3032),id(3033),id(3034)].includes(r.id)),'Active autosave, another employee and issued invoices never appear as parked drafts');
 const second=await read('',25);assert.equal(second.drafts.length,7);assert.equal(second.next,null);assert(!second.drafts.some((r:any)=>first.drafts.some((a:any)=>a.id===r.id)));
 assert.equal((await read('%')).count,0,'Literal search does not expand SQL wildcards');
 assert.equal((await read('Meera')).count,32);assert.equal((await read('',0,false,id(3031))).count,31);
 const counts=await read('',0,false,null,true);assert.equal(counts.count,32);assert.equal(counts.drafts.length,0,'Count-only does not hydrate private draft documents');
 const retained=await read('',0,false,null,true,[id(3032),id(3033),id(3034),id(9999)]);assert.deepEqual(retained.retained.map((r:any)=>r.id).sort(),[id(3032),id(3034)],'No presence or status leak for another employee or absent ID');
 const operation=randomUUID(),manage=(revision:number,op=operation,name='Wedding label',action='rename')=>db.query<any>('select manage_sales_draft($1,$2,$3,$4,$5,$6,$7,$8,$9) result',[id(1),id(2),id(3),id(9),id(3000),revision,op,action,name]);
 const renamed=(await manage(1)).rows[0].result;assert.equal(renamed.document.document.h.draft_name,'Wedding label');assert.equal(renamed.document.document.h.customer_name,'Meera Textiles');assert.equal(renamed.revision,2);
 assert.deepEqual((await manage(1)).rows[0].result,renamed,'Uncertain response retry uses the exact committed result');
 await assert.rejects(manage(1,operation,'Changed payload'),/operation_payload_changed/);await assert.rejects(manage(1,randomUUID()),/draft_changed/);
 const discarded=(await manage(2,randomUUID(),'','discard')).rows[0].result;assert.equal(discarded.status,'discarded');assert.equal((await read()).count,31);assert.equal((await read('',0,true)).count,1);
 const restored=(await manage(3,randomUUID(),'','restore')).rows[0].result;assert.equal(restored.status,'active');assert.equal((await read()).count,32);
 assert.equal((await db.query<any>('select count(*)::int n from inventory_movements')).rows[0].n,0);assert.equal((await db.query<any>('select count(*)::int n from sales_receipts')).rows[0].n,0,'Draft actions never create money or inventory facts');
 await assert.rejects(db.query('select sales_v2_draft_worklist($1,$2,$3,$4)',[id(1),id(2),id(3),id(9999)]),/scope_denied/);
 for(const role of ['anon','authenticated']){await db.exec(`set role ${role}`);await assert.rejects(read(),/permission denied/);await db.exec('reset role');}
 console.log('PASS private parked draft worklist: 25/7 pages, counts without documents, current/active/issued/other-employee exclusions, old-draft recovery, literal search, source-scoped retained status, customer-safe rename/replay/stale guard, discard/restore and no stock or receipts.');
}finally{await db.close();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
