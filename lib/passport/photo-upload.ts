import { captureJSON, saveAcquiredSource } from "@/lib/smart-capture/client";
import {
  purchasePhotos,
  storePurchasePhoto,
  queuePurchasePhoto,
  type PurchasePhoto,
} from "@/lib/threadflo/purchase-photo-outbox";
const defaults = {
  store: storePurchasePhoto,
  read: purchasePhotos,
  request: captureJSON,
  upload: saveAcquiredSource,
  queue: queuePurchasePhoto,
};
/** Persist bytes before starting any network work; used by all photo entry points. */
export async function retainProductPhoto(
  file: File,
  target: PurchasePhoto["target"],
  context: NonNullable<PurchasePhoto["productPhoto"]>,
  scope: string,
) {
  const row: PurchasePhoto = {
    id: crypto.randomUUID(),
    scope,
    lineId: target.lineId || "main",
    target,
    file,
    createdAt: Date.now(),
    status: "pending",
    productPhoto: context,
  };
  await storePurchasePhoto(row);
  return row;
}
export async function uploadProductPhoto(row: PurchasePhoto, io = defaults) {
  await io.queue(row.id, async () => {
    // A retry may hold an old React snapshot. Keep the persisted reservation
    // and attachment identity rather than uploading the same original again.
    let saved = (await io.read(row.scope)).find(r => r.id === row.id) || row;
    saved = {...saved, productPhoto: saved.productPhoto || row.productPhoto};
    const persist = async (patch: Partial<PurchasePhoto>) => {
      saved = { ...saved, ...patch };
      await io.store(saved);
    };
    try {
      await persist({ status: "pending", error: undefined });
      if (!saved.productPhoto) throw Error("Photo context is missing.");
      if (!saved.asset) {
        if (!saved.file)
          throw Error("Original photo unavailable on this device.");
        const started=performance.now(),startedAt=new Date().toISOString();
        const asset=await io.upload(saved.file, saved.target, undefined, {
            checkpoint: saved.uploadCheckpoint,
            onCheckpoint: async (uploadCheckpoint) =>
              persist({ uploadCheckpoint }),
          });
        await persist({asset,photoTimings:[...(saved.photoTimings||[]),{stage:"upload",startedAt,finishedAt:new Date().toISOString(),elapsedMs:performance.now()-started}].slice(-12) as PurchasePhoto["photoTimings"]});
      }
      if (!saved.productPhoto!.runId) {
        const started=performance.now(),startedAt=new Date().toISOString();
        const result = await io.request(
          `/api/capture/assets/${saved.asset!.id}/finalize`,
          {
            operationId: saved.id,
            role: saved.productPhoto!.role,
            replaceId: saved.productPhoto!.replaceId,
            makeMain: saved.productPhoto!.makeMain,
            componentId:saved.productPhoto!.componentId,
          },
        );
        if (
          typeof result.profileId !== "string" ||
          typeof result.runId !== "string" ||
          result.status !== "attached"
        )
          throw Error(
            "Photo attachment was not confirmed. Retry the retained original.",
          );
        await persist({
          photoTimings:[...(saved.photoTimings||[]),{stage:"attach_and_enqueue",startedAt,finishedAt:new Date().toISOString(),elapsedMs:performance.now()-started}].slice(-12) as PurchasePhoto["photoTimings"],
          productPhoto: {
            ...saved.productPhoto!,
            profileId: result.profileId,
            attached: true,
            runId: result.runId,
          },
        });
      }
      await persist({
        status: "stored",
        file: undefined,
        uploadCheckpoint: undefined,
      });
    } catch (e) {
      await persist({
        status: "failed",
        error:
          e instanceof Error
            ? e.message
            : "Photo save interrupted. Retry the retained original.",
      });
      throw e;
    }
  });
  return (await io.read(row.scope)).find((r) => r.id === row.id) || row;
}

/** First status observation on this exact local photo/run, separate from model inference and upload. */
export async function noteProductResultObserved(scope:string,runId:string){
 const rows=await purchasePhotos(scope);for(const row of rows){if(row.productPhoto?.runId!==runId||row.photoTimings?.some(t=>t.stage==='result_status_observed'))continue;const at=new Date().toISOString();await storePurchasePhoto({...row,photoTimings:[...(row.photoTimings||[]),{stage:'result_status_observed',startedAt:new Date(row.createdAt).toISOString(),finishedAt:at,elapsedMs:Date.now()-row.createdAt}]});}
}
