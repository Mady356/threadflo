import {uploadPurchaseInvoice} from '@/lib/threadflo/purchase-invoice-upload';
import {purchasePhotos,storePurchasePhoto,type PurchasePhoto} from '@/lib/threadflo/purchase-photo-outbox';
import type {CaptureTarget} from '@/lib/server/smart-capture';

/** Same one-transfer, durable outbox path as PurchaseEntry; no /extract waterfall. */
export async function startInvoiceIngestion(files:File[],target:CaptureTarget,scope:string,onReserved:(id:string)=>void,id:string=crypto.randomUUID()){
 const previous=(await purchasePhotos(scope)).find(r=>r.id===id);
 if(!previous&&!files.length)throw Error('The original is not available on this device. Select the original invoice to resume.');
 const row:PurchasePhoto=previous||{id,scope,lineId:'__invoice__',target,invoiceFiles:files,status:'pending',createdAt:Date.now()};
 if(!previous)await storePurchasePhoto(row);
 if(row.invoiceIngestion)onReserved(row.invoiceIngestion);
 return uploadPurchaseInvoice(row,undefined,undefined,onReserved);
}
