import type { Sale } from "./types";
import { calculate } from "./domain";
export const safeFilename = (s: string) => s.replace(/[^a-zA-Z0-9._-]+/g, "_");
const amount = (n: number) =>
  (n / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const ascii = (s: string) =>
  s.replace(/₹/g, "INR ").replace(/[^\x20-\x7e]/g, " ");
export async function invoicePDF(sale: Sale): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  doc.setTitle(`Demonstration tax invoice ${sale.id}`);
  doc.setAuthor(sale.seller.name);
  const regular = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.24, 0.22, 0.18),
    green = rgb(0.09, 0.27, 0.18),
    muted = rgb(0.46, 0.43, 0.39),
    border = rgb(0.89, 0.85, 0.78);
  let page = doc.addPage([595.28, 841.89]),
    y = 790;
  const write = (
    text: string,
    x: number,
    yy: number,
    size = 9,
    strong = false,
  ) =>
    page.drawText(ascii(text), {
      x,
      y: yy,
      size,
      font: strong ? bold : regular,
      color: ink,
    });
  const rule = () => {
    page.drawLine({
      start: { x: 42, y },
      end: { x: 553, y },
      thickness: 0.6,
      color: border,
    });
    y -= 18;
  };
  function wrap(text: string, width = 85) {
    const words = ascii(text).split(/\s+/),
      out: string[] = [];
    let current = "";
    for (const word of words) {
      if ((current + " " + word).length > width) {
        out.push(current);
        current = word;
      } else current += (current ? " " : "") + word;
    }
    if (current) out.push(current);
    return out;
  }
  function header(continuation = false) {
    page.drawRectangle({ x: 42, y: 795, width: 511, height: 3, color: green });
    write(sale.seller.name.toUpperCase(), 42, 768, 18, true);
    write("TAX INVOICE", 425, 770, 12, true);
    write(sale.seller.address, 42, 748, 8);
    write(
      `GSTIN: ${sale.seller.gstin || "Unregistered demo business"}`,
      42,
      734,
      8,
    );
    write(`Invoice: ${sale.id}`, 42, 706, 10, true);
    write(`Date: ${sale.date}`, 402, 706, 9);
    write("FICTIONAL DESIGN REVIEW - NOT FOR COMMERCIAL USE", 42, 689, 8);
    write(`Bill to: ${sale.customer.name}`, 42, 661, 10, true);
    write(`Phone: ${sale.customer.phone}`, 42, 646, 9);
    wrap(sale.customer.address, 70)
      .slice(0, 2)
      .forEach((t, i) => write(t, 42, 631 - i * 12, 8));
    write(
      `Customer GSTIN: ${sale.customer.gstin || "Not registered"}`,
      42,
      600,
      8,
    );
    write("Place of supply: Maharashtra (demo)", 340, 600, 8);
    if (sale.sourceOrder)
      write(`Source order: ${sale.sourceOrder}`, 42, 585, 8);
    y = continuation ? 562 : 562;
    rule();
    write("DESCRIPTION / BUSINESS CODE", 42, y, 8, true);
    write("HSN/SAC", 300, y, 8, true);
    write("QTY", 360, y, 8, true);
    write("RATE (INR)", 404, y, 8, true);
    write("AMOUNT (INR)", 478, y, 8, true);
    y -= 13;
    rule();
  }
  header();
  const calculated = calculate(
    sale.lines,
    sale.billDiscount,
    sale.charges,
    sale.chargeTax,
  );
  for (const [i, l] of sale.lines.entries()) {
    if (y < 195) {
      write(`Continued on next page - ${sale.id}`, 42, 64, 8);
      page = doc.addPage([595.28, 841.89]);
      header(true);
    }
    write(l.name, 42, y, 9, true);
    write(l.hsn, 301, y, 8);
    write(`${l.qty} ${l.unit}`, 354, y, 8);
    write(l.rate === null ? "Pending" : amount(l.rate), 403, y, 8);
    write(amount(calculated.rows[i].gross), 482, y, 8);
    y -= 14;
    for (const t of wrap(`${l.code} | ${l.colour} | ${l.size}`, 50).slice(
      0,
      2,
    )) {
      write(t, 42, y, 7);
      y -= 11;
    }
    write(
      `GST ${l.tax}% incl. | Line discount INR ${amount(l.discount)} | Bill discount share INR ${amount(calculated.rows[i].billDiscount)}`,
      42,
      y,
      7,
    );
    y -= 18;
    rule();
  }
  if (y < 290) {
    page = doc.addPage([595.28, 841.89]);
    header(true);
  }
  y -= 4;
  const totalRow = (label: string, value: string, strong = false) => {
    write(label, 310, y, 9, strong);
    write(value, 470, y, 9, strong);
    y -= 19;
  };
  totalRow("Bill discount", amount(sale.billDiscount));
  totalRow(
    `Additional charges (GST ${sale.chargeTax}% incl.)`,
    amount(sale.charges),
  );
  totalRow("Taxable value", amount(sale.taxable));
  if (sale.taxMode === "IGST") totalRow("IGST", amount(sale.tax));
  else {
    totalRow("CGST", amount(Math.floor(sale.tax / 2)));
    totalRow("SGST", amount(sale.tax - Math.floor(sale.tax / 2)));
  }
  totalRow("GRAND TOTAL (INR)", amount(sale.total), true);
  totalRow("Advance allocated", amount(sale.advanceApplied));
  totalRow("Receipts at issue", amount(sale.paid));
  totalRow(
    "Balance at issue",
    amount(sale.total - sale.paid - sale.advanceApplied),
    true,
  );
  write(
    "Rates are GST-inclusive. Tax classifications are illustrative demonstration values.",
    42,
    115,
    8,
  );
  write(
    "Issued from the confirmed snapshot; later master edits do not change this document.",
    42,
    101,
    8,
  );
  write("For " + sale.seller.name, 407, 76, 9);
  write("Authorised signature", 425, 45, 8);
  doc.getPages().forEach((p, i) => {
    p.drawText(`Page ${i + 1} of ${doc.getPageCount()}  |  ${sale.id}`, {
      x: 42,
      y: 28,
      size: 7,
      font: regular,
      color: muted,
    });
  });
  return doc.save();
}
export async function invoiceFiles(sale: Sale): Promise<File[]> {
  const bytes = await invoicePDF(sale);
  return pdfPageFiles(bytes, sale.id, `${sale.id}_tax-invoice.pdf`);
}
export async function slipFiles(name: string, text: string): Promise<File[]> {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const document = await PDFDocument.create(),
    font = await document.embedFont(StandardFonts.Helvetica);
  let page = document.addPage([595.28, 841.89]),
    y = 790;
  for (const source of text.split("\n")) {
    const chunks = ascii(source).match(/.{1,88}(?:\s|$)|.{1,88}/g) ?? [""];
    for (const line of chunks) {
      if (y < 60) {
        page = document.addPage([595.28, 841.89]);
        y = 790;
      }
      page.drawText(line, {
        x: 42,
        y,
        size: 10,
        font,
        color: rgb(0.24, 0.22, 0.18),
      });
      y -= 16;
    }
  }
  document
    .getPages()
    .forEach((page, i) =>
      page.drawText(
        `${name} | Page ${i + 1} of ${document.getPageCount()} | Fictional design review`,
        { x: 42, y: 28, size: 8, font },
      ),
    );
  return pdfPageFiles(
    await document.save(),
    safeFilename(name),
    `${safeFilename(name)}.pdf`,
  );
}
async function pdfPageFiles(
  bytes: Uint8Array,
  stem: string,
  pdfName: string,
): Promise<File[]> {
  // Load the browser's native ESM build directly. Rebundling PDF.js through
  // Next's development module wrapper breaks its namespace initialization.
  const moduleUrl = "/design-review-assets/pdf.min.mjs";
  const pdfjs: typeof import("pdfjs-dist") = await import(
    /* webpackIgnore: true */ moduleUrl
  );
  pdfjs.GlobalWorkerOptions.workerSrc =
    "/design-review-assets/pdf.worker.min.mjs";
  const document = await pdfjs.getDocument({
    data: bytes.slice(),
    useSystemFonts: true,
  }).promise;
  const files: File[] = [];
  for (let n = 1; n <= document.numPages; n++) {
    const page = await document.getPage(n),
      viewport = page.getViewport({ scale: 1.8 }),
      canvas = window.document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw Error("Page-image rendering is unavailable.");
    await page.render({ canvasContext: context, canvas, viewport }).promise;
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) =>
          b ? resolve(b) : reject(Error("Could not render invoice page.")),
        "image/png",
      ),
    );
    files.push(
      new File([blob], `${stem}_page-${n}.png`, { type: "image/png" }),
    );
  }
  await document.destroy();
  files.push(
    new File([new Uint8Array(bytes)], pdfName, {
      type: "application/pdf",
    }),
  );
  return files;
}
export function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
