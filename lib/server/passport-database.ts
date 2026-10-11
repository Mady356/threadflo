import {Pool} from 'pg';
import {captureActor,captureDB} from './smart-capture';
import {AuthError} from './auth';
import type {OperationalActor} from './operational/authz';
let pool:Pool|undefined;
export function passportLocalDB(){
 const url=process.env.THREADFLO_PASSPORT_TEST_DATABASE_URL;if(!url)return null;
 const parsed=new URL(url);
 if(process.env.NODE_ENV==='production'||!['127.0.0.1','localhost'].includes(parsed.hostname)||!/^\/threadflo_passport_test_[a-z0-9_]+$/.test(parsed.pathname))throw Error('Passport tests require a new isolated loopback database.');
 return pool||=new Pool({connectionString:url,max:4});
}
export async function passportActor(request:Request):Promise<OperationalActor>{
 if(!passportLocalDB())return captureActor(request);
 const token=process.env.THREADFLO_PASSPORT_TEST_TOKEN;
 if(!token||request.headers.get('x-passport-test-token')!==token)throw new AuthError('Local test token required.',403);
 const role=request.headers.get('x-passport-test-role')==='sales'?'sales':'owner';
 return {userId:'40000000-0000-4000-8000-000000000001',businessId:'40000000-0000-4000-8000-000000000002',businessGroupId:'40000000-0000-4000-8000-000000000003',role,isDemo:true};
}
/** Real PostgreSQL fixture adapter, disabled in production. No simulated saves. */
export function passportDatabase():ReturnType<typeof captureDB>{
 const local=passportLocalDB();if(!local)return captureDB();
 const identifier=(s:string)=>{if(!/^[a-z_]+$/.test(s))throw Error('Invalid SQL identifier');return `"${s}"`;};
 const tables=new Set(['products','company_entities','entity_access','clothing_profiles','inventory_locations','inventory_units','capture_assets']);
 return {
  from(table:string){if(!tables.has(table))throw Error('Unsupported passport table');let columns='*',one=false,limit=10001,order='';const filters:string[]=[],values:unknown[]=[];
   const q:any={select(s='*'){columns=s==='*'?'*':s.split(',').map(identifier).join(',');return q;},eq(k:string,v:unknown){values.push(v);filters.push(`${identifier(k)}=$${values.length}`);return q;},limit(n:number){limit=Math.min(10001,Math.max(1,n));return q;},order(k:string){order=` order by ${identifier(k)}`;return q;},maybeSingle(){one=true;return q;},async then(resolve:(r:unknown)=>unknown,reject:(e:unknown)=>unknown){try{const r=await local.query(`select ${columns} from ${identifier(table)}${filters.length?' where '+filters.join(' and '):''}${order} limit ${limit}`,values);return resolve({data:one?r.rows[0]||null:r.rows,error:null});}catch(e){return resolve({data:null,error:e});}}};return q;
  },
  async rpc(name:string,args:Record<string,unknown>){if(name!=='save_clothing_profile'&&name!=='passport_stock_summary')throw Error('Unsupported passport command');try{const r=name==='passport_stock_summary'?await local.query('select passport_stock_summary($1,$2,$3) as saved',[args.p_group,args.p_product,args.p_entity]):await local.query('select save_clothing_profile($1,$2,$3,$4) as saved',[args.p_business,args.p_id,args.p_revision,args.p_document]);return {data:r.rows[0].saved,error:null};}catch(error){return {data:null,error};}},
 } as unknown as ReturnType<typeof captureDB>;
}
