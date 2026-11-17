import assert from 'node:assert/strict';
import {localSharePhotos} from '../lib/threadflo/local-share-photos';
import {loadPurchaseSharePhotos,sharePhotoLines} from '../lib/threadflo/purchase-share';
import type {VoucherDocument} from '../lib/threadflo/voucher-config';
import type {PurchasePhoto} from '../lib/threadflo/purchase-photo-outbox';
async function main(){
 const doc={id:'draft',form:'pe',conf:{},history:[],h:{company_entity_id:'branch'},lines:[{id:'line',pid:'',name:'Kurta',code:'K-1',photoUploadId:'upload'}]} as VoucherDocument;
 const row:PurchasePhoto={id:'upload',scope:'scoped',lineId:'line',createdAt:1,status:'pending',file:new File(['unchanged-original'],'original.jpg',{type:'image/jpeg'}),target:{entity:'branch',mode:'product',targetType:'draft',targetId:'draft',lineId:'line'}};
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Cloud must not be fetched');};
 try{
  const photos=await loadPurchaseSharePhotos(doc,true,localSharePhotos(doc,[row]));
  assert.equal(photos.length,1);assert.equal(await photos[0].text(),'unchanged-original');assert.equal(photos[0].name,'K-1_front.jpg');
  for(const bad of [{...row,lineId:'other'}, {...row,target:{...row.target,entity:'other'}},{...row,id:'other'},{...row,target:{...row.target,targetId:'other'}}])assert.equal(localSharePhotos(doc,[bad]).size,0);
  await assert.rejects(loadPurchaseSharePhotos(doc),/capturing device/);
  assert.deepEqual(await loadPurchaseSharePhotos({lines:[{id:'no-photo',name:'Manual item'}]} as any),[]);
  const sparse={...doc,lines:[{id:'blank',pid:'',code:'blank',name:'No photo'},...doc.lines]};
  assert.deepEqual(sharePhotoLines(sparse).map(({item,i})=>[item.id,i]),[['line',1]]);
  const sparsePhotos=await loadPurchaseSharePhotos(sparse,true,localSharePhotos(sparse,[row]));
  assert.equal(sparsePhotos[0].name,'K-1_front.jpg');
 }finally{globalThis.fetch=original;}
 console.log('PASS local originals shared without a cloud request; exact line/scope isolation; missing device bytes reported; photo-free invoice supported.');
}
void main();
