import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const base=process.env.PASSPORT_TEST_BASE_URL||'http://127.0.0.1:3141';
if(new URL(base).hostname!=='127.0.0.1')throw Error('Local API tests only');
const id=(n:number)=>`40000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const headers={'x-passport-test-token':'passport-local-test-only',cookie:'satvaseekr_dev_auth=1','Content-Type':'application/json'};
async function main(){
 const path=`${base}/api/products/${id(6)}/passport`;
 const get=async()=>{const r=await fetch(path,{headers});assert.equal(r.status,200);return r.json();};
 const post=async(body:unknown,role='owner')=>fetch(path,{method:'POST',headers:{...headers,'x-passport-test-role':role},body:JSON.stringify(body)});
 const initial=await get(),revision=initial.profile.revision;
 const body={profileId:id(7),operationId:randomUUID(),revision,edits:[{action:'set',target:{component_id:'saree',region_id:'body'},attribute:'colour.primary',value:'maroon'}]};
 const responses=await Promise.all([post(body),post({...body,operationId:randomUUID(),edits:[{...body.edits[0],value:'blue'}]})]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
 const committed=responses[0].status===200?body:null;
 if(committed){const replay=await post(body);assert.equal(replay.status,200);assert.equal((await replay.json()).profile.revision,revision+1);assert.equal((await post({...body,edits:[{...body.edits[0],value:'green'}]})).status,409);}
 const after=await get();assert.equal(after.profile.revision,revision+1);
 assert.equal((await post({...body,operationId:randomUUID(),revision:after.profile.revision},'sales')).status,403);
 assert.equal((await fetch(path+'?profile='+id(99),{headers})).status,404);
 assert.equal((await fetch(`${base}/api/products/${id(99)}/passport`,{headers})).status,404);
 assert.equal((await fetch(`${path}/photo/supplier_doc?profile=${id(7)}`,{headers:{...headers,'x-passport-test-role':'sales'}})).status,404);
 assert.deepEqual(after.profile.subject,initial.profile.subject);
 assert.equal(after.product.code,initial.product.code);
 assert.equal(after.profile.evidence.some((e:{kind:string})=>e.kind==='document_text'||e.kind==='record_field'||e.kind==='staff_note'),false);
 console.log('PASS real local API: two concurrent reviewers, one CAS winner; stale/mismatched operation rejection; forbidden Sales writes; mismatched product/profile/document evidence rejection; unchanged SKU/subject.');
}
void main();
