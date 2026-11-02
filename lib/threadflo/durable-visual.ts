import { F, type VoucherDocument, type VoucherLine } from "@/lib/threadflo/voucher-config";
import { ownerSuggestions } from "@/lib/threadflo/photo-review";
import {receiptPartitions} from './receipt-partitions';

const FIELDS = ["visualType", "visualColorName", "visualCollar", "visualDecoration", "visualFabric"] as const;
const FIELD_SET = new Set<string>(FIELDS);

export type DurableMaster = {
  productId: string;
  imageId: string;
  url: string;
  sha256: string;
  jobId: string | null;
  jobStatus: "queued" | "processing" | "ready" | "needs_review" | "failed" | null;
  inputs: { observedHex: string; borderBands: number; motifGroups: number } | null;
  corrections: { field: string; originalValue: string; correctedValue: string; verified: false; createdAt: string }[];
};

export type DraftEnvelope = { savedAt: number; doc: VoucherDocument };

const heldPhotos = new Map<string, File>();
export function holdGarmentFile(lineId: string, file: File) { heldPhotos.set(lineId, file); }
export function heldGarmentFile(lineId: string) { return heldPhotos.get(lineId) || null; }

export function photoUrl(businessId: string, imageId: string) {
  return `/api/visual-decomposition/photos/${businessId}/${imageId}`;
}

const LEGACY_UPLOAD = /^\/uploads\/[A-Za-z0-9._-]{1,180}$/;
const LEGACY_ADOPT = /^\/api\/visual-decomposition\/photos\/(grp-generic|vision-lab)\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

export function legacyPhotoAction(photo: string | undefined) {
  if (!photo) return null;
  if (LEGACY_UPLOAD.test(photo)) return { kind: "upload" as const, path: photo };
  const adopt = LEGACY_ADOPT.exec(photo);
  if (!adopt) return null;
  return { kind: "adopt" as const, sourceBusiness: adopt[1], imageId: adopt[2] };
}

export function stripTransientPhotos(doc: VoucherDocument, businessId: string) {
  const copy = structuredClone(doc);
  for (const line of copy.lines) {
    if(line.receiptPartitions)line.receiptPartitions=JSON.stringify(receiptPartitions(line).map(partition=>{const row={...partition};if(row.photo?.startsWith('blob:'))delete row.photo;return row;}));
    if (typeof line.photo === "string" && line.photo.startsWith("blob:") && line.visualImageId) line.photo = photoUrl(businessId, String(line.visualImageId));
    else if (typeof line.photo === "string" && line.photo.startsWith("blob:")) delete line.photo;
  }
  return copy;
}

function validDocument(value: unknown): value is VoucherDocument {
  if (!value || typeof value !== "object") return false;
  const doc = value as VoucherDocument;
  return typeof doc.id === "string" && Object.prototype.hasOwnProperty.call(F, doc.form)
    && Boolean(doc.h && typeof doc.h === "object" && doc.conf && typeof doc.conf === "object")
    && Array.isArray(doc.history) && Array.isArray(doc.lines)
    && doc.lines.every(line => line && typeof line.id === "string" && typeof line.name === "string");
}

export function parseDraft(raw: string | null): DraftEnvelope | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as DraftEnvelope | VoucherDocument;
    if (parsed && "doc" in parsed && validDocument(parsed.doc) && Number.isFinite(parsed.savedAt)) return parsed;
    if (parsed && validDocument(parsed)) return { savedAt: 0, doc: parsed };
  } catch { return null; }
  return null;
}

export function chooseDraft(local: DraftEnvelope | null, remote: DraftEnvelope | null) {
  if (!local?.doc?.lines) return remote?.doc?.lines ? remote : null;
  if (!remote?.doc?.lines) return local;
  return remote.savedAt > local.savedAt ? remote : local;
}

export function masterPatch(master: DurableMaster, category?: string | null, fabric?: string | null): Partial<VoucherLine> {
  const patch: Partial<VoucherLine> = {
    photo: master.url, visualOrigin: "master", visualImageId: master.imageId, visualSha: master.sha256,
    visualUploadStatus: "stored", photoPending: false, visualReused: true, visualJobId: master.jobId || "",
  };
  if (master.jobStatus === "queued" || master.jobStatus === "processing") patch.visualStatus = "processing";
  else if (master.jobStatus === "failed") patch.visualStatus = "failed";
  else if (master.inputs) {
    patch.visualStatus = "ready";
    const suggestions = ownerSuggestions({ category, fabric, ...master.inputs });
    for (const key of FIELDS) {
      patch[`${key}Original`] = suggestions[key];
      patch[key] = suggestions[key];
    }
  }
  const seen = new Set<string>();
  for (const correction of master.corrections) {
    if (correction.verified || seen.has(correction.field) || !FIELD_SET.has(correction.field)) continue;
    seen.add(correction.field);
    patch[correction.field] = correction.correctedValue;
    if (!patch[`${correction.field}Original`]) patch[`${correction.field}Original`] = correction.originalValue;
    patch.visualReview = "edited";
  }
  return patch;
}
