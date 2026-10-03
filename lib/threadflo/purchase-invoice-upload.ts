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

/** Persist every completed page so reopening/retrying never reuploads that page. */
export async function uploadPurchaseInvoice(
  row: PurchasePhoto,
  io = {
    read: purchasePhotos,
    store: storePurchasePhoto,
    upload: (file: File, target: CaptureTarget, options?: Parameters<typeof saveAcquiredSource>[3]) =>
      saveAcquiredSource(file, target, undefined, { ...options, deferVerification: true }),
    request: captureJSON,
  },
  progress?: (message: string) => void,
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
        "/api/capture/invoices/start",
        {
          target: current.target,
          assetIds: pages.map((x) => x.id),
        },
        60000,
      );
      report(uploadDiagnostic('start-reading'));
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
