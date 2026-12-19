import type { SavedCapture } from "@/lib/smart-capture/client";
import type { CaptureTarget } from "@/lib/server/smart-capture";

export type PurchasePhoto = {
  id: string;
  scope: string;
  lineId: string;
  receiptPartitionId?:string;
  createdAt: number;
  target: CaptureTarget;
  file?: File;
  asset?: SavedCapture;
  uploadCheckpoint?: import('@/lib/smart-capture/client').UploadCheckpoint;
  status: "pending" | "failed" | "stored";
  error?: string;
  invoiceFiles?: File[];
  /** A manual attachment keeps the entered invoice and never starts extraction. */
  invoiceSourceOnly?: boolean;
  invoiceDiagnostics?: import('@/lib/smart-capture/upload-diagnostics').UploadDiagnostic[];
  invoiceUploadCheckpoints?: Record<number, import('@/lib/smart-capture/client').UploadCheckpoint>;
  invoicePages?: (SavedCapture & { name: string; mime: string })[];
  /** Original file positions, including completed pages after an upload gap. */
  invoicePageSlots?: Record<number, SavedCapture & { name: string; mime: string }>;
  invoiceRun?: { id: string; stage: string };
  /** Camera page provenance, aligned with invoiceFiles/invoicePages by position. */
  invoiceScanPages?: InvoiceScanPage[];
  /** Local multi-page scan rows. Unfinalized sessions and their pages are never uploaded. */
  invoiceScan?: InvoiceScan;
  invoiceIngestion?: string;
  photoTimings?:{stage:"upload"|"attach_and_enqueue"|"result_status_observed";startedAt:string;finishedAt:string;elapsedMs:number}[];
  productPhoto?: {profileId?:string;category:string;role:string;componentId?:string;replaceId?:string;makeMain:boolean;attached?:boolean;runId?:string;capturePurpose?:import('@/lib/smart-capture/photo-quality').CapturePurpose;captureQuality?:import('@/lib/smart-capture/photo-quality').PhotoQuality};
};
export type InvoiceScanPage = {
  pageId: string;
  version: number;
  corners: import('@/lib/smart-capture/scanner').Quad | null;
  method: 'video_frame' | 'camera_still' | 'upload';
  width: number | null;
  height: number | null;
  automatic: boolean;
  capturedAt: number;
  /** Server document_scan derivative chosen for reading; null = original by decision. */
  scan?: string | null;
  scanError?: string;
};
export type InvoiceScan =
  | { role: 'session'; session: string; order: string[]; revision: number; startedAt: number; finalized: boolean; history: { at: number; event: 'add' | 'retake' | 'remove' | 'move' | 'corners'; pageId: string; version: number }[] }
  | { role: 'page'; session: string; page: InvoiceScanPage; active: boolean };
/** Scan rows that must stay out of upload/restore loops until Done. */
export const isInvoiceScanDraft = (row: PurchasePhoto) =>
  Boolean(row.invoiceScan && (row.invoiceScan.role === 'page' || !row.invoiceScan.finalized));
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
/** Read a scope and write the change in one IndexedDB transaction, so concurrent
 * taps or tabs see either all of a scan-session change or none of it. */
export async function transactPurchasePhotos<T>(
  scope: string,
  change: (rows: PurchasePhoto[]) => { put?: PurchasePhoto[]; remove?: string[]; result: T },
): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction("photos", "readwrite"), store = tx.objectStore("photos");
    let result: T, failure: unknown;
    const request = store.index("scope").getAll(scope);
    request.onsuccess = () => {
      try {
        const next = change(request.result);
        result = next.result;
        next.put?.forEach((row) => store.put(row));
        next.remove?.forEach((id) => store.delete(id));
      } catch (e) {
        failure = e;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = () =>
      reject(failure || Error("Device storage is unavailable or full. This page has not been saved; keep it open and retry."));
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
