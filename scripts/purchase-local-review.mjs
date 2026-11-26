/** Real operational routes + isolated local Auth/Postgres/Storage. No hosted keys,
 * copied customer records, mocked APIs, cloud inference or ERP writes. */
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
const root=resolve(new URL('..',import.meta.url).pathname);
const cli=process.env.SUPABASE_LOCAL_CLI;
if(!cli)throw Error('Set SUPABASE_LOCAL_CLI to the installed Supabase CLI JavaScript entry point. Start this checkout’s local stack first.');
const status=JSON.parse(execFileSync(process.execPath,[cli,'status','--output','json'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}));
const api=new URL(status.API_URL),db=new URL(status.DB_URL);
if(api.hostname!=='127.0.0.1'||api.port!=='55421'||db.hostname!=='127.0.0.1'||db.port!=='55422'||db.pathname!=='/postgres')throw Error('Refusing anything except the configured isolated Purchase local stack.');
const production=process.argv.includes('--production');
const env={...process.env,NEXT_PUBLIC_SUPABASE_URL:status.API_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY:status.ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:status.SERVICE_ROLE_KEY,SATVASEEKR_APP_ENV:'development',NEXT_PUBLIC_SATVASEEKR_APP_ENV:'development',NEXT_PUBLIC_OPERATIONAL_BACKEND:'supabase',NEXT_DIST_DIR:production?'.next-purchase-production':'.next-purchase-local'};
const admin=createClient(status.API_URL,status.SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
export const localReview={email:'owner@purchase.threadflo.test',password:'LocalPurchaseReview-2026!'};
let user;
for(let page=1;page<=10;page++){const result=await admin.auth.admin.listUsers({page,perPage:100});if(result.error)throw result.error;user=result.data.users.find(u=>u.email===localReview.email);if(user||result.data.users.length<100)break;}
if(!user){const result=await admin.auth.admin.createUser({...localReview,email_confirm:true,user_metadata:{full_name:'Purchase review owner'}});if(result.error)throw result.error;user=result.data.user;}
const workspace=await admin.rpc('create_owner_workspace',{p_user_id:user.id,p_full_name:'Purchase review owner',p_business_name:'Local Purchase Review · Fictional',p_business_types:['retail'],p_city:'Main Godown',p_language:'en'});if(workspace.error)throw workspace.error;
const business=workspace.data.business_id;
const branch=await admin.from('company_entities').select('id,name').eq('business_group_id',business).single();if(branch.error)throw branch.error;
const locations=await admin.from('inventory_locations').select('id,name').eq('company_entity_id',branch.data.id);if(locations.error)throw locations.error;
if(!locations.data.some(l=>l.name==='Showroom')){const r=await admin.from('inventory_locations').insert({business_group_id:business,company_entity_id:branch.data.id,name:'Showroom',location_type:'shop',is_active:true});if(r.error)throw r.error;}
const supplierId='70f4559b-f152-4f4e-8e9f-1a332e1f2091';
const supplier=await admin.from('external_parties').select('id,business_group_id').eq('id',supplierId).maybeSingle();if(supplier.error)throw supplier.error;
if(supplier.data&&supplier.data.business_group_id!==business)throw Error('Local fixture supplier belongs to a different workspace. Nothing overwritten.');
if(!supplier.data){const r=await admin.from('external_parties').insert({id:supplierId,business_group_id:business,name:'Example Textiles · Fictional',party_type:'supplier',metadata:{supplier_code:'ET'},gstin:'19AAACS1234F1Z5',location:'12 Market Road, Kolkata'});if(r.error)throw r.error;}
const draftId='9a3637f0-29ec-4f48-a47d-ddbe21872ca7';
const key=`threadflo:draft:v1:${business}:${user.id}:${branch.data.id}:pe:${draftId}`;
const existing=await admin.from('voucher_drafts').select('draft_key').eq('business_id',business).eq('user_id',user.id).eq('draft_key',key).maybeSingle();if(existing.error)throw existing.error;
const recorded=await admin.from('purchase_entries').select('id').eq('business_group_id',business).eq('invoice_number','LOCAL-REVIEW-1042').limit(1);if(recorded.error)throw recorded.error;
if(!existing.data&&!recorded.data.length){
 const main=locations.data[0].id;
 const document={id:draftId,form:'pe',h:{item_identity_version:3,purchase_receiving_version:1,company_entity_id:branch.data.id,godown:main,party:supplierId,supplier_name:'Example Textiles · Fictional',supplier_gstin:'19AAACS1234F1Z5',purchase_supplier_state:'matched',bill_no:'LOCAL-REVIEW-1042',date:'2026-11-20',purchase_manual_entry:true,physical_receipt_confirmed:false,tax_treatment:'cgst_sgst',reverse:false,buyer_name:'Local Purchase Review · Fictional',buyer_state:'West Bengal',payment_terms:'30 days'},lines:[{id:'28989eb4-ad0a-4803-b14e-bc862b2db025',pid:'',name:'Cotton kurta',code:'',supplierCode:'CK18',category:'kurta',qty:12,receivedQty:12,unit:'pcs',rate:500,gst:5,hsn:'6206',receiptPartitions:JSON.stringify([{id:'navy-m',colour:'Navy',size:'M',quantity:8,location:main},{id:'navy-l',colour:'Navy',size:'L',quantity:4,location:main}])},{id:'da90c05c-d1d7-4389-99c1-519ca7060edb',pid:'',name:'Kids shirt',code:'',supplierCode:'KS07',category:'shirt',qty:8,receivedQty:8,unit:'pcs',rate:350,gst:5,hsn:'6205',receiptPartitions:JSON.stringify([{id:'white-6y',colour:'White',size:'6Y',quantity:8,location:main}])}],conf:{},history:[]};
 const r=await admin.rpc('save_voucher_draft',{p_business_id:business,p_user_id:user.id,p_key:key,p_saved_at:Date.now(),p_document:document});if(r.error)throw r.error;
}
console.log('Local Purchase review ready. Fictional data only; hosted databases and inference are not connected.');
console.log(`Sign in at http://127.0.0.1:3195/login with ${localReview.email} and the local-only password documented in scripts/purchase-local-review.mjs.`);
if(!process.argv.includes('--seed-only')){
 const require=createRequire(import.meta.url), next=require.resolve('next/dist/bin/next');
 if(production&&!process.argv.includes('--no-build'))execFileSync(process.execPath,[next,'build'],{cwd:root,env,stdio:'inherit'});
 const child=spawn(process.execPath,[next,production?'start':'dev','--hostname','127.0.0.1','--port','3195'],{cwd:root,env,stdio:'inherit'});
 process.on('SIGINT',()=>child.kill('SIGINT'));process.on('SIGTERM',()=>child.kill('SIGTERM'));child.on('exit',code=>{process.exitCode=code||0;});
}
