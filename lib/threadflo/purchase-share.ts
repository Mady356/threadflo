import { calculate, number, type VoucherDocument } from "./voucher-config";
import { invoiceInterstate } from "./purchase-invoice";
import { shareFilename } from "./purchase-entry";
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
export async function loadPurchaseSharePhotos(doc: Pick<VoucherDocument, 'lines'>, includeOriginals = true, localPhotos:LocalSharePhotos=new Map()): Promise<File[]> {
    let totalBytes = 0;
    let failed = false;
    return mapConcurrent(sharePhotoLines(doc, localPhotos), 3, async ({item,i}) => {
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
      return new File(
          [blob],
          `${String(i + 1).padStart(2, "0")}-${shareFilename(item.code)}.${blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg"}`,
          { type: blob.type },
        );
      } catch(error) { failed=true; throw error; }
    });
}

export async function preparePurchaseShare(
  doc: VoucherDocument,
  includeOriginals = true,
  localPhotos:LocalSharePhotos=new Map(),
): Promise<PurchaseShareBundle> {
  const [{ PDFDocument, rgb }, { default: fontkit }] = await Promise.all([
    import("pdf-lib"),
    import("@pdf-lib/fontkit"),
  ]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [interBytes, tiroBytes, photos] = await Promise.all([
    loadFont("/fonts/threadflo/Inter-VariableFont.ttf"),
    loadFont("/fonts/threadflo/TiroDevanagariHindi-Regular.ttf"),
    loadPurchaseSharePhotos(doc, includeOriginals, localPhotos),
  ]);
  const inter = await pdf.embedFont(interBytes),
    tiro = await pdf.embedFont(tiroBytes);
  const photoByLine = new Map(sharePhotoLines(doc, localPhotos).map(({item}, i) => [item.id, photos[i]]));
  let page = pdf.addPage([595, 842]),
    y = 790;
  const ink = rgb(26 / 255, 26 / 255, 46 / 255),
    blue = rgb(139 / 255, 158 / 255, 196 / 255);
  const line = (text: string, size = 10, title = false, x = 40) => {
    const font = title ? tiro : inter;
    // Wrap on actual font widths; never clip long supplier/item text.
    let row = "";
    const draw = () => {
      if (y < 55) {
        page = pdf.addPage([595, 842]);
        y = 790;
      }
      page.drawText(row, { x, y, size, font, color: ink });
      y -= size + 7;
      row = "";
    };
    for (const char of text.replace(/[\r\n]/g, " ")) {
      if (font.widthOfTextAtSize(row + char, size) > 555 - x) draw();
      row += char;
    }
    if (row) draw();
  };
  page.drawRectangle({ x: 40, y: 813, width: 515, height: 5, color: blue });
  line("threadflo", 14, true);
  // Threadflo's record of the purchase — never presented as the supplier's original invoice.
  line("Purchase record", 25, true);
  line(`${doc.confirmed && doc.h.purchase_stage !== "received" ? "Posted" : doc.h.purchase_stage === "received" ? "Received, not posted" : "Draft, not posted"} · Prepared in Threadflo from the supplier invoice; not the supplier's original`, 8);
  y -= 8;
  line(String(doc.h.supplier_name || "Supplier"), 13);
  line(
    `GSTIN: ${doc.h.supplier_gstin || "—"} · ${doc.h.supplier_address || ""}`,
  );
  line(
    `Invoice ${doc.h.bill_no || ""} · ${doc.h.date} · Terms ${doc.h.payment_terms || "—"}`,
  );
  y -= 10;
  const t = calculate(doc, invoiceInterstate(doc));
  for (const [index, item] of t.lines.map(
    (item, index) => [index, item] as const,
  )) {
    if (y < 125) {
      page = pdf.addPage([595, 842]);
      y = 790;
    }
    const top = y;
    const photo = photoByLine.get(item.id);
    if (photo) {
    const bitmap = await createImageBitmap(photo);
    const canvas = document.createElement("canvas");
    const scale = Math.min(200 / bitmap.width, 200 / bitmap.height, 1);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas
      .getContext("2d")!
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const thumbnail = await pdf.embedPng(canvas.toDataURL("image/png"));
    const fitted = thumbnail.scaleToFit(40, 48);
    page.drawImage(thumbnail, {
      x: 40,
      y: top - 40,
      width: fitted.width,
      height: fitted.height,
    });
    }
    line(`${index + 1}. ${item.supplierCode || "Supplier code not provided"}`, 11, false, 90);
    line(
      `${number(item.qty)} ${item.unit || "pcs"} × ₹${number(item.rate).toFixed(2)} · Amount ₹${item.taxable.toFixed(2)}`,
      10,
      false,
      90,
    );
    y = Math.min(y - 5, top - 60);
  }
  y -= 5;
  line("Transport and delivery", 15, true);
  for (const [key, label] of [
    ["transporter", "Transporter"],
    ["lr_no", "LR"],
    ["lr_date", "LR date"],
    ["vehicle", "Vehicle"],
    ["eway", "E-way bill"],
    ["parcels", "Packages"],
    ["weight", "Weight (kg)"],
  ])
    if (doc.h[key] !== undefined && doc.h[key] !== "")
      line(`${label}: ${doc.h[key]}`);
  y -= 10;
  for (const [label, value] of [
    ["Items amount", t.goodsTaxable],
    ["Freight", number(doc.h.freight)],
    ["Packing", number(doc.h.packing)],
    ["Other charges", number(doc.h.other_ch)],
    ["Overall discount", -number(doc.h.discount_ch)],
    ["Taxable value", t.taxable],
    ["IGST", t.igst],
    ["CGST", t.cgst],
    ["SGST", t.sgst],
    ["Round off", t.round],
  ] as const)
    if (value || ["Items amount", "Taxable value", "Round off"].includes(label))
      line(`${label}: ₹${value.toFixed(2)}`);
  line(
    `Net amount: ₹${t.net.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
    17,
  );
  const bytes = await pdf.save();
  return {
    invoice: new File(
      [new Uint8Array(bytes)],
      `Threadflo-purchase-${shareFilename(doc.h.bill_no)}.pdf`,
      { type: "application/pdf" },
    ),
    photos,
  };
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
  if (!navigator.canShare?.({ files }) || !navigator.share)
    throw Error(
      "This phone cannot share these attachments together. Share the invoice and photos separately, or download them below.",
    );
  await navigator.share({
    files,
    title: "Purchase invoice",
  });
}
