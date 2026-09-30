import assert from 'node:assert/strict';
import { ResultCache, mapConcurrent } from '../lib/async-work';
import { applySuggestions } from '../components/threadflo/PurchasePhotoReview';
import { hydrateOperationalFromServer } from '../lib/operational/hydrate';
import type { OwnerSuggestions } from '../lib/threadflo/photo-review';

async function main() {
  let active=0, peak=0;
  const result=await mapConcurrent([1,2,3,4,5],2,async value=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;return value*2;});
  assert.deepEqual(result,[2,4,6,8,10]); assert.equal(peak,2);
  const cache=new ResultCache<number>(2,10_000); let calls=0;
  const work=async()=>{calls++;await new Promise(r=>setTimeout(r,5));return calls;};
  assert.deepEqual(await Promise.all([cache.get('tenant-a:photo',work,()=>true),cache.get('tenant-a:photo',work,()=>true)]),[1,1]);
  assert.equal(await cache.get('tenant-a:photo',work,()=>true),1);
  assert.equal(await cache.get('tenant-b:photo',work,()=>true),2);
  await cache.get('third',work,()=>true);
  assert.equal(await cache.get('tenant-a:photo',work,()=>true),4);
  await assert.rejects(cache.get('failure',async()=>{throw new Error('temporary');},()=>true));
  assert.equal(await cache.get('failure',async()=>42,()=>true),42);
  const uncached=new ResultCache<number>();let retries=0;
  for(let i=0;i<2;i++)await uncached.get('bad',async()=>++retries,()=>false);
  assert.equal(retries,2);
  const expired=new ResultCache<number>(1,1);
  await expired.get('old',async()=>1,()=>true);await new Promise(r=>setTimeout(r,5));
  assert.equal(await expired.get('old',async()=>2,()=>true),2);
  const suggestions={visualType:'Kurta',visualColorName:'Blue',visualCollar:'V-neck',visualDecoration:'Embroidery',visualFabric:'Cotton'} as OwnerSuggestions;
  const line={id:'line',pid:'p',name:'Kurta',code:'K',visualCollar:'Round neck',visualCollarOriginal:'Round neck'};
  assert.equal(applySuggestions(line,suggestions).visualCollar,undefined);
  assert.equal(applySuggestions(line,suggestions).visualCollarOriginal,'V-neck');
  assert.equal(applySuggestions({...line,visualCollar:'Mandarin collar',visualReview:'edited'},suggestions).visualCollar,undefined);
  const originalFetch=globalThis.fetch;
  const originalBackend=process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND;
  const originalEnvironment=process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV;
  Object.defineProperty(globalThis,'window',{value:{},configurable:true});
  process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND='supabase';
  process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV='development';
  try {
    let requests=0, complete!:(response:Response)=>void;
    globalThis.fetch=async()=>{requests++;return new Promise<Response>(resolve=>{complete=resolve;});};
    const first=hydrateOperationalFromServer(), second=hydrateOperationalFromServer();
    assert.equal(requests,1);assert.equal(first,second);
    complete(new Response(JSON.stringify({data:{},complete:true})));
    assert.equal((await second).ok,true);
    globalThis.fetch=async()=>{throw new Error('connection failed');};
    await assert.rejects(hydrateOperationalFromServer(),/connection failed/);
    globalThis.fetch=async()=>new Response(JSON.stringify({data:{},complete:true}));
    assert.equal((await hydrateOperationalFromServer()).ok,true);
  } finally {
    globalThis.fetch=originalFetch;
    Reflect.deleteProperty(globalThis,'window');
    if(originalBackend===undefined)delete process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND;else process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND=originalBackend;
    if(originalEnvironment===undefined)delete process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV;else process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV=originalEnvironment;
  }
  console.log('PASS latency: bounded parallelism, cache deduplication/isolation/eviction/expiry/retry, progressive suggestions preserve edits, hydration deduplication and retry');
}
void main();
