import type { SavedCapture } from "@/lib/smart-capture/client";
import type { CaptureTarget } from "@/lib/server/smart-capture";

export type PurchasePhoto = {
  id: string;
  scope: string;
  lineId: string;
  createdAt: number;
  target: CaptureTarget;
  file?: File;
  asset?: SavedCapture;
  uploadCheckpoint?: import('@/lib/smart-capture/client').UploadCheckpoint;
  status: "pending" | "failed" | "stored";
  error?: string;
  invoiceFiles?: File[];
  invoiceDiagnostics?: import('@/lib/smart-capture/upload-diagnostics').UploadDiagnostic[];
  invoiceUploadCheckpoints?: Record<number, import('@/lib/smart-capture/client').UploadCheckpoint>;
  invoicePages?: (SavedCapture & { name: string; mime: string })[];
  /** Original file positions, including completed pages after an upload gap. */
  invoicePageSlots?: Record<number, SavedCapture & { name: string; mime: string }>;
  invoiceRun?: { id: string; stage: string };
  invoiceIngestion?: string;
  productPhoto?: {profileId?:string;category:string;role:string;componentId?:string;replaceId?:string;makeMain:boolean;attached?:boolean;runId?:string;capturePurpose?:import('@/lib/smart-capture/photo-quality').CapturePurpose;captureQuality?:import('@/lib/smart-capture/photo-quality').PhotoQuality};
};
let database: Promise<IDBDatabase> | undefined;
function open() {
  if (!database)
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("threadflo-purchase-photos-v1", 1);
      request.onupgradeneeded = () =>
        request.result
          .createObjectStore("photos", { keyPath: "id" })
          .createIndex("scope", "scope");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        database = undefined;
        reject(
          Error(
            "Could not save this photo on your device. Keep this screen open and retry.",
          ),
        );
      };
    });
  return database;
}
export async function storePurchasePhoto(photo: PurchasePhoto) {
  return storePurchasePhotos([photo]);
}
/** Move recovery rows atomically so a storage failure cannot split their scope. */
export async function storePurchasePhotos(photos: PurchasePhoto[]) {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("photos", "readwrite");
    photos.forEach(photo=>tx.objectStore("photos").put(photo));
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () =>
      reject(
        Error(
          "Device storage is unavailable or full. This photo has not been saved; keep it open and retry.",
        ),
      );
  });
}
export async function purchasePhotos(scope: string): Promise<PurchasePhoto[]> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = db
      .transaction("photos")
      .objectStore("photos")
      .index("scope")
      .getAll(scope);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(Error("Saved device photos could not be loaded."));
  });
}
export async function removePurchasePhotos(scope: string, completedOnly = false) {
  const rows = await purchasePhotos(scope),
    db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("photos", "readwrite");
    rows.filter(row => !completedOnly || row.status === 'stored').forEach((row) => tx.objectStore("photos").delete(row.id));
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

// Two uploads at a time, shared across remounts. Reopening cannot duplicate an
// already-running upload in this browser. Each job still has a durable local row.
const active = new Map<string, Promise<void>>();
const waiting: (() => void)[] = [];
let running = 0;
export function queuePurchasePhoto(
  id: string,
  work: () => Promise<void>,
): Promise<void> {
  const previous = active.get(id);
  if (previous) return previous;
  const promise = new Promise<void>((resolve, reject) => {
    const start = () => {
      running++;
      void work()
        .then(resolve, reject)
        .finally(() => {
          running--;
          active.delete(id);
          waiting.shift()?.();
        });
    };
    if (running < 2) start();
    else waiting.push(start);
  });
  active.set(id, promise);
  return promise;
}
