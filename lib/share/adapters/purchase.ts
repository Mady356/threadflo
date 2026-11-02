"use client";

import type { ShareAdapter } from "@/components/share/ShareSheet";
import { shareFilename } from "@/lib/threadflo/purchase-entry";
import { loadPurchaseSharePhotos, loadPurchaseShareVideos, preparePurchaseShare, sharePhotoLines } from "@/lib/threadflo/purchase-share";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { SHARE_LIMIT_BYTES } from "../native";

/**
 * Purchase: the supplier's original invoice (exact stored pages, in order),
 * Threadflo's generated purchase record, item photos, or a record link.
 * Sharing never posts, receives stock or accepts extracted values.
 */

type Page = { url: string; mime?: string };

export function invoicePages(doc: VoucherDocument): Page[] {
  try {
    const pages = JSON.parse(String(doc.h.capture_pages || "[]")) as Page[];
    if (Array.isArray(pages) && pages.length) return pages;
  } catch {}
  return doc.sourceUrl ? [{ url: doc.sourceUrl, mime: doc.source === "pdf" ? "application/pdf" : "image/jpeg" }] : [];
}

/** Stored originals are served by the authorised capture route; anything else is still on the capturing device. */
const stored = (p: Page) => /^\/api\/capture\/assets\/[0-9a-f-]{36}(\?.*)?$/i.test(p.url);

const ext = (mime: string) => (mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg");

async function fetchOriginal(p: Page, signal: AbortSignal) {
  // Original bytes only: no derivative, no conversion.
  const r = await fetch(p.url.split("?")[0], { signal, cache: "no-store" });
  if (!r.ok) throw Error("A page of the original couldn't be loaded. Try again.");
  return r.blob();
}

export function purchaseShareAdapter(doc: VoucherDocument, supplierName: string): ShareAdapter {
  const pages = invoicePages(doc);
  const allStored = pages.length > 0 && pages.every(stored);
  const bill = String(doc.h.bill_no || doc.h.vchr || "");
  const photoLines = sharePhotoLines(doc);
  const videos = doc.lines.map((item, i) => ({ item, i })).filter(({ item }) => typeof item.video === "string" && item.video);
  const recordId = doc.recordId || doc.id;
  return {
    request: { sourceType: "purchase", sourceId: recordId },
    title: "Share purchase",
    subtitle: [supplierName || "Supplier", [doc.h.vchr, bill && bill !== doc.h.vchr ? `Bill ${bill}` : null].filter(Boolean).join(" · ")],
    options: [
      {
        id: "original",
        intent: "original",
        kind: "file",
        label: "Supplier invoice (original)",
        group: "Documents",
        detail: pages.length ? `${pages.length} page${pages.length === 1 ? "" : "s"} as received` : undefined,
        unavailable: !pages.length ? "No original invoice attached to this purchase." : !allStored ? "The original is still uploading from the device that captured it." : undefined,
        defaultSelected: true,
      },
      {
        id: "document",
        intent: "document",
        kind: "file",
        label: "Threadflo purchase record (PDF)",
        group: "Documents",
        detail: `${doc.confirmed && doc.h.purchase_stage !== "received" ? "Posted" : doc.h.purchase_stage === "received" ? "Received, not posted" : "Draft"} · prepared by Threadflo`,
      },
      ...(photoLines.length ? [{
        id: "photos",
        intent: "photos" as const,
        kind: "file" as const,
        label: "Item photos",
        group: "Product photos" as const,
        defaultSelected: true,
        defaultAssets: "all" as const,
        detail: `${photoLines.length} item${photoLines.length === 1 ? "" : "s"} with photos`,
        assets: photoLines.map(({ item, i }) => ({ id: item.id, label: `Item ${i + 1}`, thumbnail: typeof item.photo === "string" && /^\/api\//.test(item.photo) ? `${item.photo}?view=thumbnail` : undefined })),
      }] : []),
      ...(videos.length ? [{
        id: "videos",
        intent: "photos" as const,
        kind: "file" as const,
        group: "Videos" as const,
        label: "Videos",
        detail: "Original video file. WhatsApp may compress it; Download keeps the saved file.",
        assets: videos.map(({ item, i }) => ({ id: item.id, label: `Item ${i + 1} video` })),
      }] : []),
      { id: "link", intent: "record_link", kind: "link", label: "Threadflo link", detail: "Opens this purchase for people with access", group: "Documents" },
    ],
    async prepare(sel, signal) {
      const url = `${window.location.origin}/r/${encodeURIComponent(recordId)}`;
      if (sel.optionId === "link") return { title: `Purchase ${doc.h.vchr}`, files: [], url, text: `Purchase ${doc.h.vchr} · ${supplierName}`, format: "link" };
      if (sel.optionId === "original") {
        let total = 0;
        const files: File[] = [];
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          const blob = await fetchOriginal(p, signal);
          total += blob.size;
          if (total > SHARE_LIMIT_BYTES) throw Error("The original is too large to share in one go. Download it from the invoice view instead.");
          const type = blob.type || p.mime || "application/octet-stream";
          const suffix = pages.length > 1 ? `-p${i + 1}` : "";
          files.push(new File([blob], `Supplier-invoice-${shareFilename(bill)}${suffix}.${ext(type)}`, { type }));
        }
        return { title: `Supplier invoice ${bill}`, files, format: files.length > 1 ? "pages" : ext(files[0].type) };
      }
      if (sel.optionId === "photos") {
        const files = await loadPurchaseSharePhotos(doc, true, new Map(), sel.assetIds);
        return { title: `Purchase ${doc.h.vchr} photos`, files, format: "images" };
      }
      if (sel.optionId === "videos") {
        const files = await loadPurchaseShareVideos(doc, new Map(), sel.assetIds);
        return { title: `Purchase ${doc.h.vchr} videos`, files, text: "WhatsApp may compress video. Download keeps the saved file.", format: "videos" };
      }
      // Photos still on the capturing device are left out of the record rather than blocking it.
      const printable = { ...doc, lines: doc.lines.map((l) => (typeof l.photo === "string" && /^\/api\//.test(l.photo) ? l : { ...l, photo: "", photoUploadId: "" })) };
      const bundle = await preparePurchaseShare(printable, false);
      return { title: `Purchase record ${doc.h.vchr}`, files: [bundle.invoice], format: "pdf" };
    },
  };
}
