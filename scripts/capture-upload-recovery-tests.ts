import assert from 'node:assert/strict';
import {saveAcquiredSource,uploadFailureMessage,type UploadCheckpoint} from '../lib/smart-capture/client';
import {formatUploadDiagnostics,uploadDiagnostic,type UploadDiagnostic} from '../lib/smart-capture/upload-diagnostics';

async function main(){
 process.env.NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:54321';
 process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='sb_publishable_local_test_only';
 process.env.SATVASEEKR_APP_ENV='development';
 delete process.env.SUPABASE_SERVICE_ROLE_KEY;
 const originalFetch=globalThis.fetch;
 let scenario='retry',uploads=0,reservations=0,verifications=0;
 let expectedBytes=new TextEncoder().encode('original bytes'),expectedMime='image/jpeg';
 const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
 globalThis.fetch=async(input,init)=>{
  const url=String(input);
  if(url==='/api/capture/assets'){
   reservations++;
   const body=JSON.parse(String(init?.body));
   if(reservations>1)assert.equal(body.resumeId,'original');
   return json({id:'original',pageId:'page',version:1,bucket:'private',path:'original',token:'test-token'});
  }
  if(url==='/api/capture/assets/original'){
   verifications++;
   return scenario==='lost-response'?json({id:'original'}):json({error:'Original has not reached storage.'},409);
  }
  if(url.startsWith('http://127.0.0.1:54321/storage/v1/object/upload/sign/')){
   uploads++;
   assert.ok(init?.body instanceof ArrayBuffer,'Original must be a raw byte body, never multipart FormData');
   assert.deepEqual(new Uint8Array(init.body),expectedBytes);
   assert.equal(new Headers(init.headers).get('content-type'),expectedMime);
   assert.equal(new Headers(init.headers).get('x-upsert'),'false');
   if(scenario==='success')return json({Key:'private/original'});
   if(scenario==='retry'&&uploads===2)return json({Key:'private/original'});
   return json({statusCode:'503',error:'Unavailable',message:'secret signed URL must never appear'},503);
  }
  throw Error(`Unexpected request in isolated test: ${url}`);
 };
 const target={entity:'local',mode:'invoice' as const,targetType:'draft' as const,targetId:'draft'};
 try{
  for(const mode of ['retry','lost-response','failure']){
   scenario=mode;uploads=reservations=verifications=0;
   let checkpoint:UploadCheckpoint|undefined;
   const events:UploadDiagnostic[]=[];
   const run=saveAcquiredSource(new File(['original bytes'],'invoice.jpg',{type:'image/jpeg'}),target,undefined,{deferVerification:true,onDiagnostic:event=>events.push(event),onCheckpoint:async value=>{checkpoint=structuredClone(value);}});
   if(mode==='failure'){
    await assert.rejects(run,/storage service is temporarily unavailable/i);
    assert.equal(uploads,2);assert.equal(checkpoint?.uploaded,false);
   }else{
    assert.equal((await run).id,'original');assert.equal(checkpoint?.uploaded,true);
    assert.equal(uploads,mode==='retry'?2:1);
   }
   assert.equal(reservations,mode==='lost-response'?1:2);
   assert.ok(verifications>=1);
   assert.equal(events.find(event=>event.stage==='upload')?.status,503);
   assert.equal(events.find(event=>event.stage==='verify')?.outcome,mode==='lost-response'?'ok':'error');
   if(mode!=='lost-response')assert.equal(events.find(event=>event.stage==='verify')?.status,409);
   assert.doesNotMatch(JSON.stringify(events),/secret|token|original bytes|invoice.jpg/);
  }
  assert.doesNotMatch(uploadFailureMessage({message:'https://private?token=secret',statusCode:403}),/secret|token/);
  const report=formatUploadDiagnostics({id:'local-reference',invoiceFiles:[new File(['private invoice contents'],'supplier-name.jpg',{type:'image/jpeg'})],invoiceDiagnostics:[uploadDiagnostic('upload',{message:'https://private?token=secret',statusCode:403})]});
  assert.doesNotMatch(report,/supplier-name|private invoice|https:|secret/);
  assert.match(report,/403/);
  assert.equal(uploadDiagnostic('upload',{originalResponse:{getStatus:()=>413}}).status,413);
  assert.equal(uploadDiagnostic('upload',{status:403,statusCode:'AccessDenied'}).status,403);
  assert.equal(uploadDiagnostic('upload',{status:403,statusCode:'AccessDenied'}).code,'AccessDenied');
  assert.equal(uploadDiagnostic('verify',{name:'TimeoutError'}).kind,'timeout');
  // Both image and PDF bytes retain their exact original content and MIME.
  for(const mime of ['image/jpeg','image/png','image/webp','application/pdf']){
   scenario='success';uploads=reservations=verifications=0;expectedMime=mime;
   expectedBytes=new Uint8Array([0,255,13,10,128,42]);
   await saveAcquiredSource(new File([expectedBytes], 'original',{type:mime}),target,undefined,{deferVerification:true});
   assert.equal(uploads,1);assert.equal(reservations,1);
  }
  // A browser file may advertise a size even when its backing bytes cannot
  // be read. Fail locally, retaining the original, without reserving an asset.
  for(const kind of ['empty','truncated','unreadable']){
   uploads=reservations=verifications=0;
   const file=new File(['original bytes'],'camera.jpg',{type:'image/jpeg'});
   Object.defineProperty(file,'arrayBuffer',{value:async()=>{
    if(kind==='unreadable')throw Error('private internal detail');
    return new ArrayBuffer(kind==='empty'?0:2);
   }});
   const events:UploadDiagnostic[]=[];
   await assert.rejects(saveAcquiredSource(file,target,undefined,{onDiagnostic:event=>events.push(event)}),/could not be read completely/);
   assert.equal(uploads,0);assert.equal(reservations,0);
   assert.equal(events[0].stage,'read-bytes');assert.equal(events[0].outcome,'error');
  }
  console.log('PASS bounded signed-upload retry, lost-response verification, same-asset renewal, persisted checkpoints and safe diagnostics; no network requests.');
 }finally{globalThis.fetch=originalFetch;}
}
void main();
