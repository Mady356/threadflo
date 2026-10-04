import type {VoucherDocument} from './voucher-config';
import type {PurchasePhoto} from './purchase-photo-outbox';
import type {LocalSharePhotos} from './purchase-share';

/** Only exact, scoped outbox identities may supply local sharing bytes. */
export function localSharePhotos(doc:VoucherDocument,rows:PurchasePhoto[]):LocalSharePhotos{
 const photos=new Map<string,Blob|string>();
 for(const line of doc.lines){
  const row=rows.find(r=>r.id===line.photoUploadId&&r.lineId===line.id&&r.target.mode==='product'
   && r.target.entity===doc.h.company_entity_id
   && (r.target.targetType==='draft'?r.target.targetId===doc.id:r.target.targetId===line.pid));
  if(row?.file)photos.set(line.id,row.file);
  else if(row?.asset)photos.set(line.id,row.asset.url);
 }
 return photos;
}
