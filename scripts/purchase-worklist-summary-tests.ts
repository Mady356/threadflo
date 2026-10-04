import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
async function main(){
 const db=new PGlite();
 const id=(n:number)=>`90000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;
   create table voucher_drafts(business_id uuid,user_id uuid,draft_key text,saved_at bigint,updated_at timestamptz,document jsonb);
   create table purchase_invoice_receipts(business_id uuid,document jsonb,stage text,purchase_id uuid,draft_id text,received_at timestamptz);
   create table purchase_draft_discards(business_id uuid,user_id uuid,draft_id text,draft_key text);
   create table purchase_photo_cleanup(business_id uuid,user_id uuid,draft_id text,status text);
  `);
  await db.exec(await readFile('supabase/migrations/049_purchase_worklist_summaries.sql','utf8'));
  for(let i=0;i<30;i++) await db.query('insert into voucher_drafts values($1,$2,$3,$4,now(),$5)',[id(1),id(2),`key-${String(i).padStart(2,'0')}`,i,JSON.stringify({id:`draft-${i}`,form:'pe',h:{company_entity_id:id(3),supplier_name:'Supplier'},lines:[{private:'FULL LINE OMITTED'}]})]);
  const read=async(offset=0,stage='draft',business=id(1),user=id(2))=>(await db.query<{r:any}>('select purchase_worklist_page($1,$2,$3,$4,$5,$6) r',[business,user,id(3),stage,offset,['draft-0','draft-1']])).rows[0].r;
  const first=await read();assert.equal(first.drafts.length,25);assert.equal(first.next,25);assert.equal(first.drafts[0].item_count,1);assert.deepEqual(first.drafts[0].document.lines,[]);assert.ok(!JSON.stringify(first).includes('FULL LINE OMITTED'));
  const second=await read(25);assert.equal(second.drafts.length,5);assert.equal(second.next,null);
  assert.equal((await read(0,'draft',id(4))).drafts.length,0);assert.equal((await read(0,'draft',id(1),id(4))).drafts.length,0);
  await db.query('insert into purchase_draft_discards values($1,$2,$3,$4)',[id(1),id(2),'draft-0','key-00']);
  await db.query('insert into purchase_invoice_receipts values($1,$2,$3,$4,$5,now())',[id(1),JSON.stringify({id:'draft-1',h:{company_entity_id:id(3)},lines:[{}]}),'posted',id(9),'draft-1']);
  const updated=await read();assert.deepEqual(updated.discarded,['draft-0']);assert.deepEqual(updated.resolved,['draft-1']);assert.ok(updated.drafts.every((d:any)=>!['draft-0','draft-1'].includes(d.document.id)));
  assert.equal((await read(0,'posted')).receipts.length,1);
  assert.equal((await db.query<{ok:boolean}>(`select has_function_privilege('authenticated','purchase_worklist_page(uuid,uuid,uuid,text,integer,text[])','execute') ok`)).rows[0].ok,false);
  console.log('PASS isolated purchase summaries: pagination, full-line exclusion, tenant/user isolation, posted/discarded local reconciliation, RPC privileges.');
 }finally{await db.close();}
}
void main();
