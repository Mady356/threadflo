import type { VoucherDocument } from "./voucher-config";
import { shareFilename } from "./purchase-entry";
import {stampPurchasePhoto} from './purchase-share-photo';
import {mapConcurrent} from '@/lib/async-work';

export type PurchaseShareBundle = {
  invoice: File;
  photos: File[];
};
export type LocalSharePhotos = ReadonlyMap<string, Blob | string>;
export function sharePhotoLines(doc: Pick<VoucherDocument, 'lines'>, localPhotos: LocalSharePhotos = new Map()) {
  return doc.lines.map((item, i) => ({item, i})).filter(({item}) => localPhotos.has(item.id) || Boolean(item.photo) || Boolean(item.photoUploadId));
}
// Public immutable font bytes only. Never cache a tenant's invoice or photos globally.
const fontBytes = new Map<string, Promise<ArrayBuffer>>();
export function loadFont(url: string) {
  let pending = fontBytes.get(url);
  if (!pending) {
    pending = fetch(url, {cache: 'force-cache'}).then(r => {
      if (!r.ok) throw Error('Invoice font could not be loaded. Retry sharing.');
      return r.arrayBuffer();
    }).catch(error => { fontBytes.delete(url); throw error; });
    fontBytes.set(url, pending);
  }
  return pending;
}
export async function loadPurchaseSharePhotos(doc: Pick<VoucherDocument, 'lines'>, includeOriginals = true, localPhotos:LocalSharePhotos=new Map(), selectedIds?: readonly string[]): Promise<File[]> {
    let totalBytes = 0;
    let failed = false;
    return mapConcurrent(sharePhotoLines(doc, localPhotos).filter(({item}) => !selectedIds || selectedIds.includes(item.id)), 3, async ({item,i}) => {
      if(failed)throw Error('Photo sharing preparation stopped. Retry sharing; the purchase is unchanged.');
      try {
      const local=localPhotos.get(item.id);
      let blob:Blob;
      if(local instanceof Blob)blob=local;
      else {
      const url = typeof local==='string'?local:String(item.photo || "");
      if (!/^\/api\/(capture\/assets|visual-decomposition\/photos)\//.test(url))
        throw Error(`Item ${i + 1}'s photo is still on the capturing device. Share from that device or retry its upload; do not post again.`);
      const r = await fetch(includeOriginals ? url : `${url}?view=thumbnail`);
      if (!r.ok)
        throw Error(
          `Could not load item ${i + 1}. Retry sharing; do not post again.`,
        );
      blob = await r.blob();
      }
      if (!blob.type.startsWith("image/"))
        throw Error("The item attachment is not an image.");
      totalBytes += blob.size;
      if (totalBytes > 50 * 1024 * 1024) {
        failed = true;
        throw Error(
          "These original photos exceed the 50 MB sharing bundle limit. Download the individual photos below. The posted purchase is unchanged.",
        );
      }
      const role = shareFilename(item.photoRole || "front") || "front";
      return new File(
          [blob],
          `${shareFilename(item.code)}_${role}.${blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg"}`,
          { type: blob.type },
        );
      } catch(error) { failed=true; throw error; }
    });
}

/** Original video bytes. Nothing here transcodes or flattens a video into a document. */
export async function loadPurchaseShareVideos(doc: Pick<VoucherDocument, "lines">, localVideos: LocalSharePhotos = new Map(), selectedIds?: readonly string[]): Promise<File[]> {
  const lines = doc.lines.map((item, i) => ({ item, i })).filter(({ item }) => localVideos.has(item.id) || (typeof item.video === "string" && item.video));
  return mapConcurrent(lines.filter(({ item }) => !selectedIds || selectedIds.includes(item.id)), 2, async ({ item, i }) => {
    const local = localVideos.get(item.id);
    let blob: Blob;
    if (local instanceof Blob) blob = local;
    else {
      const url = String(item.video || "");
      if (!/^\/api\/(capture\/assets|visual-decomposition\/photos)\//.test(url))
        throw Error(`Item ${i + 1}'s video is still on the capturing device. Download it there; the purchase is unchanged.`);
      const response = await fetch(url);
      if (!response.ok) throw Error(`Could not load item ${i + 1}'s video. Retry sharing; the purchase is unchanged.`);
      blob = await response.blob();
    }
    if (!blob.type.startsWith("video/")) throw Error("This attachment is not a video, so it was left out rather than converted.");
    const ext = blob.type === "video/quicktime" ? "mov" : blob.type === "video/webm" ? "webm" : "mp4";
    const role = shareFilename(item.videoRole || "work") || "work";
    return new File([blob], `${shareFilename(item.code)}_${role}.${ext}`, { type: blob.type });
  });
}

export async function preparePurchaseShare(
  doc: VoucherDocument,
  includeOriginals = true,
  localPhotos: LocalSharePhotos = new Map(),
  includePhotos = true,
): Promise<PurchaseShareBundle> {
  const [{purchaseEntryPdf},manrope,indic,medium,rawPhotos] = await Promise.all([
    import('./purchase-entry-pdf'),
    loadFont('/fonts/threadflo/Manrope-PDF-Regular.ttf'),
    loadFont('/fonts/threadflo/TiroDevanagariHindi-Regular.ttf'),
    loadFont('/fonts/threadflo/Manrope-PDF-Medium.ttf'),
    includePhotos?loadPurchaseSharePhotos(doc,includeOriginals,localPhotos):Promise.resolve([]),
  ]);
  const bytes=await purchaseEntryPdf(doc,manrope,indic,medium);
  const lines=sharePhotoLines(doc,localPhotos);
  const photos=await mapConcurrent(rawPhotos,3,(file,i)=>stampPurchasePhoto(file,lines[i].item.code));
  return {invoice:new File([bytes],`Threadflo-purchase-${shareFilename(doc.h.bill_no)}.pdf`,{type:'application/pdf'}),photos};
}
export function downloadShareFile(file: File) {
  const url = URL.createObjectURL(file),
    a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function openPurchaseShare(
  bundle: PurchaseShareBundle,
  kind: "all" | "invoice" | "photos",
) {
  const files =
    kind === "all"
      ? [bundle.invoice, ...bundle.photos]
      : kind === "invoice"
        ? [bundle.invoice]
        : bundle.photos;
  if(files.reduce((total,file)=>total+file.size,0)>50*1024*1024)throw Error('The sharing bundle exceeds 50 MB. Download the individual attachments instead.');
  if (!navigator.canShare?.({ files }) || !navigator.share)
    throw Error(
      "This phone cannot share these attachments together. Share the invoice and photos separately, or download them below.",
    );
  await navigator.share({
    files,
    title: "Purchase invoice",
  });
}

/** Per-file fallback has exactly the same stamp as bundled sharing. */
export async function prepareSinglePurchasePhoto(doc:VoucherDocument,lineId:string,localPhotos:LocalSharePhotos=new Map()) {
 const line=doc.lines.find(l=>l.id===lineId);
 if(!line)throw Error('Item photo not found.');
 const [file]=await loadPurchaseSharePhotos({lines:[line]},true,localPhotos);
 if(!file)throw Error('No saved photo for this item.');
 return stampPurchasePhoto(file,line.code);
}
