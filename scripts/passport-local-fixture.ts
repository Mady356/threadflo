import {Pool} from 'pg';
import {readFile} from 'node:fs/promises';
import {passportFixture} from './passport-tests';
const url=process.env.THREADFLO_PASSPORT_TEST_DATABASE_URL||'';
const parsed=new URL(url);
if(!['127.0.0.1','localhost'].includes(parsed.hostname)||!/^\/threadflo_passport_test_[a-z0-9_]+$/.test(parsed.pathname))throw Error('Use a NEW isolated passport test database.');
async function main(){const db=new Pool({connectionString:url});try{
 // Deliberately no DROP, TRUNCATE or IF NOT EXISTS: refuse to overwrite any work.
 await db.query(`create table businesses(id uuid primary key);create schema auth;create table auth.users(id uuid primary key);create table company_entities(id uuid primary key);create schema storage;create table storage.buckets(id text primary key,public boolean,file_size_limit integer);
 create table products(id uuid primary key,business_group_id uuid,title text,internal_code text,barcode text,category text,current_entity_id uuid,current_location_id uuid,metadata jsonb);
 create table entity_access(user_id uuid,company_entity_id uuid,permissions jsonb);
 create table inventory_locations(id uuid primary key,company_entity_id uuid,name text,location_type text);
 create table inventory_units(id uuid primary key,product_id uuid,company_entity_id uuid,location_id uuid,quantity numeric,status text,metadata jsonb);`);
 const sql=await readFile('supabase/migrations/030_smart_capture_v2.sql','utf8');await db.query(sql);
 const id=(n:number)=>`40000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 await db.query('insert into businesses values($1);',[id(2)]);await db.query('insert into auth.users values($1)',[id(1)]);await db.query('insert into company_entities values($1)',[id(4)]);
 await db.query("insert into products values($1,$2,'Kanjivaram Saree — isolated fixture','KS-1023-MR',null,'saree',$3,$4,null)",[id(6),id(3),id(4),id(5)]);
 await db.query("insert into entity_access values($1,$2,$3)",[id(1),id(4),{view:true}]);
 const profile=passportFixture();await db.query("insert into clothing_profiles(id,business_id,user_id,entity_id,target_type,target_id,line_id,document) values($1,$2,$3,$4,'product',$5,'main',$6)",[id(7),id(2),id(1),id(4),id(6),profile]);
 for(const [i,name,type] of [[5,'Main Store','shop_floor'],[8,'Main Godown','godown'],[9,'With Ravi','external_party']] as const)await db.query('insert into inventory_locations values($1,$2,$3,$4)',[id(i),id(4),name,type]);
 for(const [i,location,qty,status,meta] of [[10,5,10,'in_stock',{}],[11,5,1,'reserved',{}],[12,5,1,'in_stock',{condition:'held'}],[13,8,6,'in_stock',{}],[14,9,5,'in_production',{unit:'pcs'}]] as const)await db.query('insert into inventory_units values($1,$2,$3,$4,$5,$6,$7)',[id(i),id(6),id(4),id(location),qty,status,meta]);
 console.log('Created isolated fixture. Image uses existing kurta solely as illustrative QA media, not a saree-analysis result.');
 }finally{await db.end();}}
void main();
