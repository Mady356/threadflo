import { captureJSON, saveAcquiredSource } from "@/lib/smart-capture/client";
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
    upload: saveAcquiredSource,
    request: captureJSON,
  },
) {
  await queuePurchasePhoto(row.id, async () => {
    let current =
      (await io.read(row.scope)).find((x) => x.id === row.id) || row;
    if (current.invoiceRun) return;
    try {
      current = { ...current, status: "pending", error: undefined };
      await io.store(current);
      const pages = [...(current.invoicePages || [])];
      const files = current.invoiceFiles || [];
      for (let i = pages.length; i < files.length; i++) {
        const asset = await io.upload(files[i], current.target);
        pages.push({ ...asset, name: files[i].name, mime: files[i].type });
        current = { ...current, invoicePages: [...pages] };
        await io.store(current);
      }
      if (!pages.length) throw Error("No saved invoice pages.");
      const selection = await io.request(
        "/api/capture/selection",
        { action: "read", target: current.target },
        20000,
      );
      const selected = await io.request(
        "/api/capture/selection",
        {
          target: current.target,
          revision: Number(selection.revision),
          assetIds: pages.map((x) => x.id),
        },
        20000,
      );
      const job = await io.request(
        "/api/capture/runs",
        {
          assetIds: pages.map((x) => x.id),
          selectionRevision: Number(selected.revision),
          scope: "all",
        },
        20000,
      );
      await io.store({
        ...current,
        invoiceFiles: undefined,
        invoiceRun: { id: String(job.id), stage: String(job.stage) },
        status: "stored",
      });
    } catch (e) {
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
