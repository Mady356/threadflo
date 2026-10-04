/** Capture one overview per invoice line, not one per unit purchased. */
export function nextPurchasePhotoIndex(lines:ReadonlyArray<{photo?:string;photoUploadId?:string}>,after=-1):number {
  return lines.findIndex((line,index)=>index>after&&!line.photo&&!line.photoUploadId);
}
