import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
async function main(){
 const db=new PGlite();
 const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create table user_profiles(user_id uuid,business_id uuid,role text);
 create table business_groups(id uuid,auth_business_id uuid);
 create table purchase_entries(id uuid,business_group_id uuid,supplier_id uuid,invoice_number text,status text,company_entity_id uuid);
 create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
 create table purchase_line_items(purchase_entry_id uuid,product_id uuid,quantity numeric);
 create table purchase_returns(purchase_entry_id uuid,product_id uuid,quantity numeric,status text);
 create function transition_purchase_invoice(p_business_id uuid,p_group_id uuid,p_actor uuid,p_draft_id uuid,p_action text,p_document jsonb,p_financial jsonb,p_is_demo boolean)
 returns jsonb language plpgsql as $fn$
 declare supplier uuid:=(p_document#>>'{h,party}')::uuid; header jsonb:=p_document->'h';
 begin
 if exists(select 1 from purchase_entries where business_group_id=p_group_id and supplier_id=supplier and lower(trim(invoice_number))=lower(trim(header->>'bill_no')) and status is distinct from 'cancelled') then raise exception 'duplicate_supplier_invoice'; end if;
 return p_document;
 end $fn$;
 insert into business_groups values('${id(2)}','${id(1)}');
 insert into user_profiles values('${id(3)}','${id(1)}','owner');
 insert into purchase_entries values('${id(4)}','${id(2)}','${id(5)}',' INV/1 ','posted','${id(6)}');
 insert into purchase_line_items values('${id(4)}','${id(7)}',12);
 `);
 await db.exec(readFileSync('supabase/migrations/051_purchase_duplicate_resolution.sql','utf8'));
 const approved=async(mode:string,ids=[id(4)],actor=id(3))=>(await db.query<{ok:boolean}>('select purchase_duplicate_approved($1,$2,$3,$4,$5,$6) ok',[id(1),id(2),actor,id(5),'inv/1',JSON.stringify({duplicate_resolution:mode,duplicate_purchase_ids:JSON.stringify(ids)})])).rows[0].ok;
 assert.equal(await approved(''),false);
 assert.equal(await approved('keep_both'),true);
 const transition=(h:Record<string,string>)=>db.query('select transition_purchase_invoice($1,$2,$3,$4,$5,$6,$7,$8)',[id(1),id(2),id(3),id(9),'receive',JSON.stringify({h:{party:id(5),bill_no:'inv/1',...h}}),'{}',false]);
 await assert.rejects(transition({}),/duplicate_supplier_invoice/);
 await transition({duplicate_resolution:'keep_both',duplicate_purchase_ids:JSON.stringify([id(4)])});
 await assert.rejects(transition({duplicate_resolution:'replace',duplicate_purchase_ids:JSON.stringify([id(4)])}),/duplicate_supplier_invoice/);
 assert.equal(await approved('keep_both',[id(8)]),false);
 assert.equal(await approved('keep_both',[id(4)],id(8)),false);
 assert.equal(await approved('replace'),false);
 await db.exec(`insert into purchase_returns values('${id(4)}','${id(7)}',11,'posted')`);
 assert.equal(await approved('replace'),false);
 await db.exec(`insert into purchase_returns values('${id(4)}','${id(7)}',1,'posted')`);
 assert.equal(await approved('replace'),true);
 await db.exec(`insert into entity_access values('${id(3)}','${id(6)}','{"view":false}')`);
 assert.equal(await approved('replace'),false);
 assert.equal(await approved('keep_both'),false);
 const definition=await db.query<{body:string}>(`select pg_get_functiondef('transition_purchase_invoice(uuid,uuid,uuid,uuid,text,jsonb,jsonb,boolean)'::regprocedure) body`);
 assert.match(definition.rows[0].body,/and not public.purchase_duplicate_approved/);
 await db.close();
 console.log('PASS duplicate approval: explicit choice, exact identities, role, branch and complete reversal; lifecycle guard updated.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
