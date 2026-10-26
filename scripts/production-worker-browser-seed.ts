/** Opt-in loopback fixture only. One pending exact customer piece; stable fixture IDs prevent repeated seeds. */
import assert from 'node:assert/strict';
import { productionLocalDB,closeProductionDB } from '../lib/server/production-workspace';
async function main(){
 const db=productionLocalDB();assert(db);assert.match((await db.query('select current_database() name')).rows[0].name,/^threadflo_production_isolated_/);
 const ids={visit:'00000000-0000-4000-8000-000000000091',line:'00000000-0000-4000-8000-000000000092',task:'00000000-0000-4000-8000-000000000093',product:'00000000-0000-4000-8000-000000000094',stock:'00000000-0000-4000-8000-000000000095'};
 if((await db.query('select id from sales_visits where id=$1',[ids.visit])).rowCount){console.log('Existing browser fixture retained. No duplicate seed.');return;}
 const entity='00000000-0000-4000-8000-000000000004',group='00000000-0000-4000-8000-000000000003',business='00000000-0000-4000-8000-000000000002',actor='00000000-0000-4000-8000-000000000001';
 const location=(await db.query('select id from inventory_locations where company_entity_id=$1 order by id limit 1',[entity])).rows[0].id;
 const client=await db.connect();try{await client.query('begin');
 await client.query("insert into products(id,sku,title,status,business_group_id) values($1,'BROWSER-PRODUCT','Browser pending customer item','active',$2)",[ids.product,group]);
 await client.query("insert into sales_visits(id,business_id,business_group_id,company_entity_id,location_id,created_by,document,status,total) values($1,$2,$3,$4,$5,$6,$7,'confirmed',100)",[ids.visit,business,group,entity,location,actor,{document:{h:{customer_name:'Browser fixture customer'}}}]);
 await client.query("insert into alteration_requests(id,product_id,request_type,instructions,charging_decision,status,sale_line_id) values($1,$2,'Alteration','Keep the same allocated piece','store_absorbs','not_started',$3)",[ids.task,ids.product,ids.line]);
 await client.query("insert into sales_visit_lines(id,visit_id,product_id,snapshot,quantity,total,task_id) values($1,$2,$3,$4,1,100,$5)",[ids.line,ids.visit,ids.product,{name:'Browser pending customer item',service:'Alteration',unit:'pcs'},ids.task]);
 await client.query("insert into inventory_units(id,product_id,sku,barcode,status,quantity,location_id,company_entity_id,metadata) values($1,$2,'BROWSER-PIECE','BROWSER-EXACT-PIECE','reserved',1,$3,$4,$5)",[ids.stock,ids.product,location,entity,{unit:'pcs',salesLine:ids.line,salesVisit:ids.visit,reservation:ids.visit,physicalIdentityVersion:1}]);
 await client.query('commit');console.log('Created one isolated pending customer-piece fixture.');
 }catch(e){await client.query('rollback');throw e;}finally{client.release();}
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(closeProductionDB);
