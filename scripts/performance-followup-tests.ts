import assert from 'node:assert/strict';
import {createCatalogueLoader} from '../lib/smart-capture/catalogue-loader';
import type {CatalogueProfile} from '../lib/smart-capture/catalogue';
import {loadPurchaseSharePhotos} from '../lib/threadflo/purchase-share';
import type {VoucherDocument} from '../lib/threadflo/voucher-config';
const row=(id:string,value='blue'):CatalogueProfile=>({productId:id,profileId:id,selected:[{attribute:'colour.primary',value,availability:'value',basis:'staff_observed',evidenceIds:[]}]});
async function main(){
  let active=0,peak=0,latest:CatalogueProfile[]=[];
  const loader=createCatalogueLoader(Array.from({length:650},(_,i)=>String(i)),async ids=>{
    active++;peak=Math.max(peak,active);assert.ok(ids.length<=100);
    await new Promise(r=>setTimeout(r,2));active--;return ids.map(id=>row(id));
  },rows=>{latest=rows});
  await loader.ready;assert.equal(peak,3);assert.equal(latest.length,650);
  loader.dispose();
  const pending:((rows:CatalogueProfile[])=>void)[]=[];
  const calls:string[][]=[];
  const race=createCatalogueLoader(['one'],ids=>{calls.push(ids);return new Promise(resolve=>pending.push(resolve));},rows=>{latest=rows});
  const refresh=race.refresh('one');assert.deepEqual(latest[0].selected,[]);
  pending[1]([row('one','red')]);await refresh;
  pending[0]([row('one','blue')]);await race.ready;
  assert.equal((latest[0] as CatalogueProfile).selected[0].value,'red');
  const first=race.refresh('one'),second=race.refresh('one');
  pending[3]([]);await second;pending[2]([row('one','green')]);await first;
  assert.deepEqual(latest[0].selected,[]);
  await race.refresh('outside');assert.equal(calls.length,4);
  const before=latest,last=race.refresh('one');race.dispose();const afterDispose=latest;
  pending[4]([row('one')]);await last;assert.equal(latest,afterDispose);assert.notEqual(before,afterDispose);
  const previousFetch=globalThis.fetch;
  const doc={lines:Array.from({length:7},(_,i)=>({code:'ITEM'+i,photo:'/api/capture/assets/'+i}))} as Pick<VoucherDocument,'lines'>;
  try {
    active=0;peak=0;
    globalThis.fetch=async(input)=>{active++;peak=Math.max(peak,active);const i=Number(String(input).split('/').at(-1));await new Promise(r=>setTimeout(r,(7-i)*2));active--;return new Response(String(i),{headers:{'content-type':'image/png'}})};
    const photos=await loadPurchaseSharePhotos(doc);assert.equal(peak,3);
    assert.deepEqual(await Promise.all(photos.map(p=>p.text())),['0','1','2','3','4','5','6']);
    assert.equal(photos[0].name,'ITEM0_front.png');assert.equal(photos[6].name,'ITEM6_front.png');
    globalThis.fetch=async()=>new Response('not image',{headers:{'content-type':'text/plain'}});
    await assert.rejects(loadPurchaseSharePhotos(doc),/not an image|stopped/);
    globalThis.fetch=async()=>({ok:true,blob:async()=>({type:'image/png',size:51*1024*1024})}) as Response;
    await assert.rejects(loadPurchaseSharePhotos(doc),/50 MB|stopped/);
  }finally{globalThis.fetch=previousFetch;}
  console.log('PASS: bounded catalogue batches; targeted refresh; stale response and disposed-scope isolation; cleared-value tombstones; three concurrent share downloads; stable photo order; MIME and size limits.');
}
void main();
