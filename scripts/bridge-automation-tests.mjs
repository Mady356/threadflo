// Disposable in-process PostgreSQL. Actual canonical Sales and Bridge functions;
// no credentials, network, print spooler or ERP writes.
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const db=new PGlite();
const one=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const migration=async name=>db.exec(await readFile(`supabase/migrations/${name}`,'utf8'));
try {
  // Reuse the canonical Sales test's minimal dependency schema, not a mocked payment function.
  const salesTest=await readFile('scripts/sales-workspace-tests.ts','utf8');
  const fixture=/await db\.exec\(`([\s\S]*?)`\);/.exec(salesTest)?.[1];
  assert(fixture,'Canonical Sales fixture schema must exist');
  await db.exec(fixture.replace(/\$\{id\((\d+)\)\}/g,(_,n)=>id(n)));
  await db.exec(`create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
    create table user_profiles(id uuid primary key default gen_random_uuid(),user_id uuid,business_id uuid,role text);
    insert into auth.users values('${id(8)}');insert into user_profiles(user_id,business_id,role) values('${id(8)}','${id(1)}','owner');`);
  await migration('015_fix_stock_delta_move.sql');
  await migration('027_sales_workspace.sql');
  await migration('053_threadflo_bridge.sql');
  await migration('057_bridge_receipt_review.sql');
  await migration('058_bridge_identity_baseline.sql');
  await migration('064_bridge_automation_documents.sql');
  const config={company:'Fictional company',companyGuid:'fixture-guid'};
  const scope=JSON.stringify(['tally','bridge_local_http',null,'127.0.0.1',9000,config.company,config.companyGuid]);
  await db.query("insert into erp_connections(id,business_id,provider,display_name,connection_mode,config) values($1,$2,'tally','Fictional','bridge_local_http',$3)",[id(40),id(1),config]);
  const toggle=enabled=>one('select bridge_set_automation($1,$2,$3,$4,$5,$6)',[id(1),id(40),id(8),scope,enabled,id(3)]);
  await assert.rejects(toggle(true),/approved_baseline/);
  for(const [i,kind,operation,records] of [[41,'customer','get_customers',[{sourceId:'customer-guid',sourceVersion:'1',name:'Fixture customer'}]],[42,'supplier','get_suppliers',[]],[43,'product','get_items',[]]]) {
    await db.query("insert into sync_jobs(id,business_id,connection_id,category,operation,direction,title,status,connection_scope) values($1,$2,$3,'erp',$4,'pull','Fixture','running',$5)",[id(i),id(1),id(40),operation,scope]);
    await one('select bridge_stage_source_records($1,$2,$3,$4,$5)',[id(1),id(i),scope,kind,JSON.stringify(records)]);
  }
  const record=await one('select id from bridge_source_records');
  await one("select bridge_review_source_record($1,$2,$3,'linked',$4,'Human test fixture',$5)",[id(1),record.id,id(8),id(5),scope]);
  await one('select bridge_approve_identity_baseline($1,$2,$3,$4)',[id(1),id(40),id(8),scope]);
  await toggle(true);
  const doc={id:id(60),document:{id:id(60),form:'si',h:{company_entity_id:id(3),godown:id(4),party:id(5),date:'2026-10-12',customer_name:'Fixture customer'},lines:[{id:id(61),pid:id(6),name:'Textile',code:'FIXTURE',qty:1,unit:'pcs',rate:10000,gst:0,handover:'Take now'}]}};
  const args=[id(1),id(2),id(8),id(60),0,id(62),'confirm',doc,{payments:[],allowCredit:true},{net:10000,taxable:10000,cgst:0,sgst:0,igst:0,disc:0,lines:[{settledAmount:10000}]},false];
  const command=()=>one('select sales_visit_command($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result',args);
  await command();await command();
  assert.equal(Number((await one('select count(*) n from bridge_sale_outbox')).n),1,'confirmation replay captures once');
  assert.equal((await one('select snapshot from bridge_sale_outbox')).snapshot.document.document.lines[0].name,'Textile');
  const receipt={sourceId:'receipt:allocation',voucherId:'receipt-guid',sourceVersion:'1',amount:4000,party:'Fixture customer',billReference:'SAL-FIXTURE',paymentLedger:'Fixture bank',date:'2026-10-12',cancelled:false};
  const evidence=async(n,r)=>db.query("insert into bridge_receipt_evidence(id,business_id,connection_id,connection_scope,company,source_id,voucher_id,source_version,evidence,evidence_hash) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[id(n),id(1),id(40),scope,config.company,r.sourceId,r.voucherId,r.sourceVersion,r,`hash-${n}`]);
  await evidence(70,receipt);
  const apply=n=>one('select bridge_auto_apply_receipt($1,$2) result',[id(1),id(n)]);
  assert.equal((await apply(70)).result.status,'review','unmapped receipt not guessed');
  await one('select bridge_link_receipt($1,$2,$3,$4,$5)',[id(1),id(70),id(60),id(8),'UPI']);
  const before=await one('select (select count(*) from sale_entries) sales,(select count(*) from inventory_movements) stock');
  assert.equal((await apply(70)).result.status,'applied');
  assert.equal((await apply(70)).result.status,'already_applied');
  assert.equal(Number((await one('select total-paid balance from sales_visits where id=$1',[id(60)])).balance),6000);
  assert.deepEqual(await one('select (select count(*) from sale_entries) sales,(select count(*) from inventory_movements) stock'),before);
  assert.equal(Number((await one('select count(*) n from sales_receipts')).n),1);
  await evidence(71,{...receipt,sourceVersion:'2',amount:5000});
  assert.equal((await apply(71)).result.status,'conflict');
  await evidence(72,{...receipt,sourceId:'other',voucherId:'other',paymentLedger:'Unreviewed bank'});
  assert.equal((await apply(72)).result.status,'review');
  await toggle(false);
  assert.equal((await apply(70)).result.reason,'automation disabled');
  await assert.rejects(one('select bridge_auto_apply_receipt($1,$2)',[id(9),id(70)]),/receipt_not_found/);
  await toggle(true);
  await db.query("update erp_connections set config=config||'{\"companyGuid\":\"replacement\"}' where id=$1",[id(40)]);
  assert.equal((await apply(70)).result.reason,'company changed');
  console.log('PASS: actual migrations; atomic sale outbox/replay; approved baseline gate; unmapped/payment-ledger/company/tenant fences; ₹10,000 − ₹4,000 = ₹6,000 once; no duplicate sale/stock; changed receipt conflict; automation pause.');
} finally {await db.close();}
