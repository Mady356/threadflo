import { gstStates } from "@/lib/tax/states";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { fileSafe } from "@/lib/share/filename";
import { documentFont } from "./job-slip";

export type RecordedSale = { invoice_number: string; subtotal: number; tax_total: number; discount_total: number };
export type InvoiceSeller = { name?: string; legal_name?: string; gstin?: string; address?: string | null };

export const INVOICE_LINES_PER_PAGE = 8;

export function invoicePageCount(lineCount: number) {
  return Math.max(1, Math.ceil(Math.max(lineCount, 0) / INVOICE_LINES_PER_PAGE));
}

export function invoicePageName(invoiceNumber: string, page: number) {
  return `${fileSafe(invoiceNumber)}_page-${String(page).padStart(2, "0")}.png`;
}

function lineChunks<T>(lines: T[]) {
  if (!lines.length) return [[] as T[]];
  const pages: T[][] = [];
  for (let i = 0; i < lines.length; i += INVOICE_LINES_PER_PAGE) pages.push(lines.slice(i, i + INVOICE_LINES_PER_PAGE));
  return pages;
}

/** Only saved line snapshots and recorded financial values. Never catalogue prices. */
export async function salesInvoicePdf(record: VisitRecord, sale: RecordedSale, origin: string, seller?: InvoiceSeller) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Variable Inter outlines must be embedded in full; fontkit subsetting drops glyphs in PDF viewers.
  const font = await pdf.embedFont(await documentFont(origin, "/fonts/threadflo/Inter-VariableFont.ttf"));
  const ink = rgb(.1,.1,.18), muted = rgb(.28,.3,.37);
  const width = 595, height = 842, margin = 36;
  let page = pdf.addPage([width,height]), y = height-margin;
  const money = (value: unknown) => `₹${number(value).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  const wrap = (value: string, size: number, maxWidth = width-margin*2) => {
    const rows:string[]=[]; let line="";
    for(const word of value.trim().split(/\s+/)) {
      if(line && font.widthOfTextAtSize(`${line} ${word}`,size)>maxWidth) { rows.push(line);line=""; }
      if(font.widthOfTextAtSize(word,size)<=maxWidth) { line=line?`${line} ${word}`:word;continue; }
      // Only unbroken codes need character-level wrapping.
      for(const char of word) {
        if(line && font.widthOfTextAtSize(line+char,size)>maxWidth) {rows.push(line);line="";}
        line+=char;
      }
    }
    if(line) rows.push(line.trim());
    return rows;
  };
  const ensure = (amount: number) => {
    if (y - amount < margin + 20) {
      page = pdf.addPage([width, height]);
      y = height - margin;
      page.drawText(`${sale.invoice_number} · continued`, { x: margin, y: y - 10, size: 10, font, color: muted });
      y -= 28;
    }
  };
  const text = (value:string,size=10) => {
    for(const line of wrap(value,size)) {ensure(size+6);page.drawText(line,{x:margin,y:y-size,size,font,color:ink});y-=size+6;}
  };
  const pair=(label:string,value:string)=>{ensure(20);page.drawText(label,{x:margin,y:y-10,size:10,font,color:muted});page.drawText(value,{x:width-margin-font.widthOfTextAtSize(value,10),y:y-10,size:10,font,color:ink});y-=20;};
  const h = record.document.document.h;
  const tax = record.document.document.taxSnapshot;
  if (tax) seller = { name: String(h.seller_name), gstin: tax.sellerGstin, address: String(h.seller_address) };
  const savedTaxLines = new Map(tax?.lines.map(line => [line.id, line]));
  const chunks = lineChunks(record.lines || []);
  pdf.setTitle(`Tax invoice ${sale.invoice_number}`);
  const sellerName = seller?.legal_name || seller?.name || "Seller not recorded";
  const balance = number(record.total) - number(record.returned) - number(record.paid);
  chunks.forEach((chunk, pageIndex) => {
    if (pageIndex > 0) { page = pdf.addPage([width, height]); y = height - margin; }
    text("TAX INVOICE", 16);
    text(sellerName, 12);
    if (seller?.address) text(String(seller.address));
    text(`GSTIN ${seller?.gstin || "Not recorded"}`);
    text(`Invoice ${sale.invoice_number}`);
    text(`Date ${String(h.date || "Not recorded")}`);
    text(`Billed to ${String(h.customer_name || "Customer")}`);
    if (tax) {
      if (tax.recipientGstin) text(`Recipient GSTIN ${tax.recipientGstin}`);
      if (h.recipient_address) text(`Billing address ${String(h.recipient_address)} · State ${String(h.recipient_state || "")}`);
      if (h.supply_address) text(`Delivery address ${String(h.supply_address)}`);
      const transport = [h.transporter, h.lr_no && `Receipt ${h.lr_no}`, h.vehicle && `Vehicle ${h.vehicle}`].filter(Boolean);
      if (transport.length) text(transport.join(" · "));
      text(`Place of supply ${tax.placeOfSupply} ${gstStates[tax.placeOfSupply] || ""} · Reverse charge: No`);
    }
    if (h.mobile) text(`Phone ${String(h.mobile)}`);
    text(h.tax_inclusive ? "Rates are GST-inclusive as recorded." : "Rates are GST-exclusive as recorded.", 8);
    y -= 6;
    for (const line of chunk) {
      const code = String(line.snapshot.code || "Not recorded");
      text(`${code} · ${String(line.snapshot.name || "Item")}`, 11);
      const lineTax = savedTaxLines.get(line.id);
      text(`HSN ${String(line.snapshot.hsn || "—")} · ${line.quantity} ${String(line.snapshot.unit || "pcs")} · Rate ${money(line.snapshot.rate)} · Discount ${number(line.snapshot.disc)}% · GST ${number(line.snapshot.gst)}% · ${money(lineTax ? lineTax.amount / 100 : line.total)}`);
      if (lineTax) {
        const parts = tax?.interstate ? `IGST ${money(lineTax.igst / 100)}`
          : `CGST ${money(lineTax.cgst / 100)} · ${tax?.unionTerritory ? "UTGST" : "SGST"} ${money((lineTax.sgst + lineTax.utgst) / 100)}`;
        text(`Taxable ${money(lineTax.taxable / 100)} · ${parts}`, 9);
      }
    }
    if (pageIndex === chunks.length - 1) {
      y -= 8;
      pair("Taxable subtotal", money(tax ? tax.totals.taxable / 100 : sale.subtotal));
      pair("Discount", money(tax ? tax.totals.discount / 100 : sale.discount_total));
      if (tax) {
        if (tax.interstate) pair("IGST", money(tax.totals.igst / 100));
        else {
          pair("CGST", money(tax.totals.cgst / 100));
          pair(tax.unionTerritory ? "UTGST" : "SGST", money((tax.totals.sgst + tax.totals.utgst) / 100));
        }
        pair("Round-off", money(tax.totals.roundOff / 100));
      } else pair("GST", money(sale.tax_total));
      pair("Invoice total", money(tax ? tax.totals.payable / 100 : record.total));
      if (tax) text(`For ${sellerName} · Authorised signatory`, 8);
      if (!tax) {
        pair("Payments and advances", money(record.paid));
        pair("Returns", money(record.returned));
        pair("Outstanding", money(balance));
      }
    } else text("Continued on the next page.", 8);
  });
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(`${sale.invoice_number} · ${i + 1}/${pages.length}`, { x: margin, y: 18, size: 8, font, color: muted }));
  return pdf.save();
}

/** Pixels per PDF point. 2 keeps A4 text readable in a share image. */
export const INVOICE_PAGE_SCALE = 2;

/** One PNG per PDF page, rasterised from that page. The pixels are the page. */
export async function salesInvoicePageImages(pdfBytes: Uint8Array, invoiceNumber: string) {
  // The pre-minified build avoids the Next server bundler's PDF.js export collision
  // ("Object.defineProperty called on non-object"), as in InvoicePdfPreview.
  const pdfjs: typeof import("pdfjs-dist/legacy/build/pdf.mjs") =
    // @ts-expect-error The equivalent minified entry has no separate declarations.
    await import("pdfjs-dist/legacy/build/pdf.min.mjs");
  // Bundled, PDF.js cannot locate its worker file; preload it so the in-process worker is used.
  const scope = globalThis as { pdfjsWorker?: unknown };
  // @ts-expect-error The minified worker entry has no separate declarations.
  scope.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
  const doc = await pdfjs.getDocument({ data: pdfBytes.slice(), isOffscreenCanvasSupported: false, useSystemFonts: true }).promise;
  // PDF.js types the factory as Object and its native canvas return as void.
  // Its Node renderer supplies the same canvas/context pair used by page.render.
  type Surface = { canvas: HTMLCanvasElement & { toBuffer(type: "image/png"): Buffer }; context: CanvasRenderingContext2D };
  const canvasFactory = doc.canvasFactory as { create(width: number, height: number): Surface; destroy(surface: Surface): void };
  const images: { name: string; bytes: Uint8Array; width: number; height: number }[] = [];
  try {
    for (let index = 1; index <= doc.numPages; index += 1) {
      const page = await doc.getPage(index);
      const viewport = page.getViewport({ scale: INVOICE_PAGE_SCALE });
      const surface = canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const canvas = surface.canvas;
      await page.render({ canvas: surface.canvas, canvasContext: surface.context, viewport }).promise;
      const png = canvas.toBuffer("image/png");
      images.push({ name: invoicePageName(invoiceNumber, index), bytes: new Uint8Array(png), width: canvas.width, height: canvas.height });
      page.cleanup();
      canvasFactory.destroy(surface);
    }
  } finally {
    await doc.destroy();
  }
  return images;
}
