import assert from 'node:assert/strict';
import type {Client} from 'pg';

/** Populated historical records before the new additive migrations. Fictional local data only. */
export async function seedMigrationWitness(client:Client){
 await client.query(`do $$ declare b uuid:=gen_random_uuid();g uuid:=gen_random_uuid();e uuid:=gen_random_uuid();u uuid:=gen_random_uuid();p uuid:=gen_random_uuid();l uuid:=gen_random_uuid();c uuid:=gen_random_uuid();o uuid:=gen_random_uuid();ol uuid:=gen_random_uuid();v uuid:=gen_random_uuid();vl uuid:=gen_random_uuid();ev uuid:=gen_random_uuid();s uuid:=gen_random_uuid(); begin
  insert into auth.users(id,email) values(u,'migration-witness@fixture.invalid');
  insert into businesses(id,name) values(b,'Fictional migration witness');
  insert into business_groups(id,name,auth_business_id) values(g,'Fictional group',b);
  insert into company_entities(id,name,business_group_id) values(e,'Fictional branch',g);
  insert into inventory_locations(id,name,company_entity_id,business_group_id) values(l,'Fictional stock room',e,g);
  insert into products(id,title,status,business_group_id,current_entity_id) values(p,'Fictional migration article','active',g,e);
  insert into customers(id,name,phone,business_group_id) values(c,'Fictional customer','0000000000',g);
  insert into sales_orders(id,business_id,business_group_id,company_entity_id,customer_id,reference,revision,status,document,created_by)
   values(o,b,g,e,c,'SO-MIGRATION-WITNESS',1,'open',jsonb_build_object('id',o,'entity',e,'lines',jsonb_build_array(jsonb_build_object('id',ol,'kind','ready','productId',p,'unit','pcs','quantity',2,'invoiced',1,'cancelled',0,'fulfilment','Ready'))),u);
  insert into inventory_units(id,product_id,company_entity_id,location_id,status,quantity,barcode,metadata)
   values(s,p,e,l,'in_stock',1,'FICTIONAL-MIGRATION-WITNESS','{"unit":"pcs"}');
  insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,customer_id,created_by,document,status,total,paid,revision)
   values(v,b,g,e,l,c,u,jsonb_build_object('id',v,'document',jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('id',vl,'sourceSalesOrderId',o,'sourceSalesOrderLineId',ol,'unit','pcs','qty',1)))),'confirmed',500,100,1);
  insert into sale_entries(id,business_group_id,company_entity_id,invoice_number,sale_date,total,status,sales_visit_id)
   values(gen_random_uuid(),g,e,'SI-MIGRATION-WITNESS','2026-11-23',500,'confirmed',v);
  insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total,handed) values(vl,v,p,'{"unit":"pcs"}',1,500,1);
  insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id) values(ev,v,b,'confirm','{}',u);
  insert into sales_receipts(visit_id,event_id,amount,mode) values(v,ev,100,'Cash');
  insert into sales_order_invoice_allocations(invoice_line_id,event_id,business_id,company_entity_id,order_id,line_id,order_revision,visit_id,quantity,source_snapshot,actual_snapshot)
   values(vl,ev,b,e,o,ol,1,v,1,'{"unit":"pcs"}','{"source":"historical-fictional-witness"}');
  insert into sales_order_reservations(id,business_id,company_entity_id,order_id,line_id,stock_id,quantity,source_snapshot,created_by)
   values(gen_random_uuid(),b,e,o,ol,s,1,'{"unit":"pcs"}',u);
 end $$;`);
}

export async function publicRows(client:Client,columns?:Record<string,string[]>){
 const tables=(await client.query("select relname from pg_class where relnamespace='public'::regnamespace and relkind='r' order by relname")).rows;
 const state:Record<string,{count:number;hash:string;columns:string[]}>={};
 for(const {relname} of tables){
  assert.match(relname,/^[a-z0-9_]+$/);
  // Later additive migrations may add columns; compare exactly the columns that existed at the witness point.
  const cols=columns?.[relname]??(await client.query("select attname from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped order by attnum",[`public.${relname}`])).rows.map(r=>r.attname as string);
  const row=cols.length?(await client.query(`select count(*)::int count,md5(coalesce(string_agg(r::text,'|' order by r::text),'')) hash from (select jsonb_build_object(${cols.map(c=>`'${c}',t.${JSON.stringify(c)}`).join(',')}) r from public.${relname} t) x`)).rows[0]:{count:0,hash:''};
  state[relname]={...row,columns:cols};
 }
 return state;
}
