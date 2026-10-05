import { captureJSON, saveAcquiredSource } from "@/lib/smart-capture/client";
import type { CaptureTarget } from "@/lib/server/smart-capture";
import {uploadDiagnostic,type UploadDiagnostic} from '@/lib/smart-capture/upload-diagnostics';
import {mapConcurrent} from '@/lib/async-work';
import {
  purchasePhotos,
  queuePurchasePhoto,
  storePurchasePhoto,
  type PurchasePhoto,
} from "./purchase-photo-outbox";

type IngestionReservation={id:string;sessions:Record<string,unknown>[]};
type InvoiceUploadIO={read:typeof purchasePhotos;store:typeof storePurchasePhoto;upload:(file:File,target:CaptureTarget,options?:Parameters<typeof saveAcquiredSource>[3])=>ReturnType<typeof saveAcquiredSource>;request:typeof captureJSON;reserve?:(row:PurchasePhoto)=>Promise<IngestionReservation>};

/** Persist every completed page so reopening/retrying never reuploads that page. */
export async function uploadPurchaseInvoice(
  row: PurchasePhoto,
  io:InvoiceUploadIO = {
    read: purchasePhotos,
    store: storePurchasePhoto,
    upload: (file: File, target: CaptureTarget, options?: Parameters<typeof saveAcquiredSource>[3]) =>
      saveAcquiredSource(file, target, undefined, { ...options, deferVerification: true }),
    request: captureJSON,
    reserve:async row=>await captureJSON('/api/vision/documents/reserve',{id:row.id,target:row.target,files:row.invoiceFiles?.map(f=>({name:f.name.slice(0,160),mime:f.type,size:f.size}))}) as unknown as IngestionReservation,
  },
  progress?: (message: string) => void,
  onReserved?: (id:string)=>void,
) {
  await queuePurchasePhoto(row.id, async () => {
    let current =
      (await io.read(row.scope)).find((x) => x.id === row.id) || row;
    if (current.invoiceRun) return;
    const report=(event:UploadDiagnostic)=>{current={...current,invoiceDiagnostics:[...(current.invoiceDiagnostics||[]),event].slice(-40)};};
    let startingReading=false;
    try {
      current = { ...current, status: "pending", error: undefined };
      await io.store(current);
      const files = current.invoiceFiles || [];
      const metric=(event:string)=>console.info('[invoice-ingestion-client]',{id:current.id,event,elapsedMs:Date.now()-current.createdAt});
      // Existing pre-cutover checkpoints finish through the original durable path.
      // New reservations establish the extraction identity before any file transfer.
      if(io.reserve && (current.invoiceIngestion || (!current.invoicePages?.length && !Object.keys(current.invoicePageSlots||{}).length && !Object.keys(current.invoiceUploadCheckpoints||{}).length))){
        const reservation=await io.reserve(current);
        const checkpoints={...current.invoiceUploadCheckpoints};
        reservation.sessions.forEach((session,i)=>{checkpoints[i]=session.uploaded?{target:JSON.stringify(current.target),session,uploaded:true}:checkpoints[i]?{...checkpoints[i],session}: {target:JSON.stringify(current.target),session,uploaded:false};});
        current={...current,invoiceIngestion:reservation.id,invoiceUploadCheckpoints:checkpoints};
        await io.store(current);metric('reserved');onReserved?.(reservation.id);
      }
      const slots:NonNullable<PurchasePhoto['invoicePageSlots']>={...current.invoicePageSlots};
      (current.invoicePages||[]).forEach((page,index)=>{slots[index] ||= page;});
      let write=Promise.resolve(),uploadError:unknown;
      const missing=files.map((_,i)=>i).filter(i=>!slots[i]);
      // Drain both workers before recording failure: a late successful page
      // must never overwrite failed state or disappear from recovery metadata.
      await mapConcurrent(missing,2,async i=>{
        if(uploadError)return;
        try {
          progress?.(`Uploading page ${i + 1} of ${files.length}`);
          metric('upload_start');
          const asset=await io.upload(files[i],current.target,{
            onDiagnostic:report,
            checkpoint:current.invoiceUploadCheckpoints?.[i],
            onCheckpoint:async checkpoint=>{
              // Persist plain snapshots: the uploader mutates its live checkpoint.
              current={...current,invoiceUploadCheckpoints:{...current.invoiceUploadCheckpoints,[i]:structuredClone(checkpoint)}};
              const snapshot=current;
              write=write.then(()=>io.store(snapshot));
              await write;
            },
          });
          slots[i]={...asset,name:files[i].name,mime:files[i].type};
          metric('upload_complete');
          const prefix:NonNullable<PurchasePhoto['invoicePages']>=[];
          for(let j=0;slots[j];j++)prefix.push(slots[j]);
          current={...current,invoicePages:prefix,invoicePageSlots:{...slots}};
          const snapshot=current;
          write=write.then(()=>io.store(snapshot));
          await write;
        } catch(error){uploadError ||= error;}
      });
      await write;
      if(uploadError)throw uploadError;
      const pages=[...(current.invoicePages||[])];
      if(files.length&&pages.length!==files.length)throw Error('Some invoice pages are not uploaded yet. Retry the retained originals.');
      if (!pages.length) throw Error("No saved invoice pages.");
      progress?.("Verifying the original and starting invoice reading");
      startingReading=true;
      const job = await io.request(
        current.invoiceIngestion ? `/api/vision/ingestions/${current.invoiceIngestion}` : "/api/capture/invoices/start",
        {
          target: current.target,
          assetIds: pages.map((x) => x.id),
        },
        60000,
      );
      report(uploadDiagnostic('start-reading'));
      metric('extraction_queued');
      startingReading=false;
      await io.store({
        ...current,
        invoiceFiles: undefined,
        invoicePageSlots: undefined,
        invoiceUploadCheckpoints: undefined,
        invoiceRun: { id: String(job.id), stage: String(job.stage) },
        status: "stored",
      });
    } catch (e) {
      if(startingReading)report(uploadDiagnostic('start-reading',e));
      await io.store({
        ...current,
        status: "failed",
        error:
          e instanceof Error
            ? e.message
            : "Invoice upload paused. Original saved on this device.",
      });
      throw e;
    }
  });
  return (await io.read(row.scope)).find((x) => x.id === row.id)!;
}
