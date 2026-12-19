/** Synthetic digital invoice PDFs (fictional suppliers, fictional GSTINs). Deterministic; `--write` commits them. */
import { mkdirSync, writeFileSync } from "node:fs";
import { PDFDocument, StandardFonts, type PDFPage, type PDFFont } from "pdf-lib";
import sharp from "sharp";

export const FIXTURE_DIR = "scripts/fixtures/digital-invoices";
type Row = string[];
type Layout = { supplier: string[]; buyer: string[]; meta: string[]; head: Row; rows: Row[]; totals: Row[]; cols: number[] };

const GARMENT: Layout = {
  supplier: ["SYNTHETIC LOOMS PRIVATE LIMITED", "Plot 4, Fictional Textile Park, Surat 395000", "GSTIN: 24AAACS0000A1Z5  Phone: 0000000000"],
  buyer: ["Bill to: Example Boutique", "12 Sample Road, Pune 411000", "GSTIN: 27AAACE0000B1Z2  State: Maharashtra"],
  meta: ["TAX INVOICE   Invoice No: SL/2026/0412   Date: 14/11/2026   Place of supply: 27-Maharashtra"],
  head: ["Sr", "Description", "Article", "HSN", "Qty", "Unit", "Rate", "Disc%", "Taxable"],
  rows: [
    ["1", "Banarasi silk saree, zari border", "SL-BN-221", "5007", "4", "pcs", "6,250.00", "5", "23,750.00"],
    ["2", "Chanderi kurta set, printed", "SL-CK-118", "6204", "10", "pcs", "1,180.00", "0", "11,800.00"],
    ["3", "Cotton cambric fabric", "SL-FB-009", "5208", "42.50", "m", "96.00", "0", "4,080.00"],
  ],
  totals: [["Freight & Packing", "1,100.00"], ["CGST @2.5% on 40,730.00", "1,018.25"], ["SGST @2.5% on 40,730.00", "1,018.25"], ["Round off", "-0.50"], ["Grand Total", "42,766.00"]],
  cols: [30, 50, 230, 300, 345, 380, 415, 470, 510],
};
const CAP: Layout = {
  supplier: ["FICTIONAL HEADWEAR CO.", "Unit 9, Example Industrial Estate, Ludhiana 141000", "GSTIN 03AAAFH0000C1Z9"],
  buyer: ["Consignee: Sample Caps Store, Bengaluru 560000", "GSTIN 29AAACS0000D1Z4"],
  meta: ["Invoice # FH-88213", "Invoice date 2026-11-20", "IGST applicable (inter-state)"],
  head: ["SKU", "Item", "Qty", "UOM", "Unit price", "Amount"],
  rows: [
    ["CAP-NVY-S", "Six-panel cotton twill cap, navy, size S", "300", "pcs", "145.00", "43,500.00"],
    ["CAP-NVY-M", "Six-panel cotton twill cap, navy, size M", "200", "pcs", "145.00", "29,000.00"],
    ["CAP-BLK-ADJ", "Trucker mesh cap, black, adjustable", "120", "pcs", "160.00", "19,200.00"],
  ],
  totals: [["Sub total", "91,700.00"], ["Trade discount 2%", "-1,834.00"], ["Freight", "1,500.00"], ["Packing", "400.00"], ["IGST 12%", "11,005.92"], ["Total", "102,771.92"]],
  cols: [30, 110, 340, 380, 420, 500],
};

function draw(page: PDFPage, font: PDFFont, bold: PDFFont, l: Layout, rows = l.rows, opts: { header?: boolean; totals?: Row[]; continued?: string } = {}) {
  let y = 800;
  const t = (s: string, x: number, f = font, size = 9) => { page.drawText(s, { x, y, size, font: f }); };
  if (opts.header !== false) {
    for (const [i, s] of l.supplier.entries()) { t(s, 30, i ? font : bold, i ? 9 : 13); y -= 16; }
    y -= 6; for (const s of l.buyer) { t(s, 30); y -= 13; }
    y -= 6; for (const s of l.meta) { t(s, 30, bold); y -= 13; }
  } else { t(opts.continued || "", 30, bold); y -= 20; }
  y -= 10; l.head.forEach((h, i) => t(h, l.cols[i], bold)); y -= 16;
  for (const r of rows) { r.forEach((c, i) => t(c, l.cols[i])); y -= 14; }
  if (opts.totals) { y -= 10; for (const [k, v] of opts.totals) { t(k, 330, font); t(v, 480); y -= 14; } }
}

async function textPdf(layouts: { l: Layout; rows?: Row[]; header?: boolean; totals?: Row[] | null; continued?: string }[]) {
  const doc = await PDFDocument.create(); doc.setCreationDate(new Date(0)); doc.setModificationDate(new Date(0));
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const p of layouts) draw(doc.addPage([595, 842]), font, bold, p.l, p.rows, { header: p.header, totals: p.totals === null ? undefined : p.totals ?? p.l.totals, continued: p.continued });
  return doc;
}
// A "scan": the same invoice as pixels only, with no text layer.
async function scanPng(l: Layout) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const lines = [...l.supplier, ...l.buyer, ...l.meta, l.head.join("   "), ...l.rows.map(r => r.join("   ")), ...l.totals.map(r => r.join("   "))];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1190" height="1684"><rect width="100%" height="100%" fill="#f4f1ea"/>${lines.map((s, i) => `<text x="50" y="${70 + i * 34}" font-family="Helvetica" font-size="22" fill="#222">${esc(s)}</text>`).join("")}</svg>`;
  return sharp(Buffer.from(svg)).rotate(0.6, { background: "#f4f1ea" }).png().toBuffer();
}
async function addScan(doc: PDFDocument, l: Layout, stamp?: string) {
  const page = doc.addPage([595, 842]), img = await doc.embedPng(await scanPng(l));
  page.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
  if (stamp) page.drawText(stamp, { x: 30, y: 20, size: 8, font: await doc.embedFont(StandardFonts.Helvetica) });
}
const save = (doc: PDFDocument, classic = false) => doc.save({ useObjectStreams: !classic }).then(b => Buffer.from(b));

export async function fixtures(): Promise<Record<string, Buffer>> {
  const out: Record<string, Buffer> = {};
  out["garment-text.pdf"] = await save(await textPdf([{ l: GARMENT }]));
  out["cap-text.pdf"] = await save(await textPdf([{ l: CAP }]));
  out["cap-multipage-text.pdf"] = await save(await textPdf([
    { l: CAP, rows: CAP.rows.slice(0, 2), totals: null },
    { l: CAP, rows: CAP.rows.slice(2), header: false, continued: "Invoice # FH-88213 (continued) - Page 2" },
  ]));
  const bad = structuredClone(GARMENT); bad.totals[bad.totals.length - 1] = ["Grand Total", "45,000.00"]; bad.meta = ["TAX INVOICE   Invoice No: SL/2026/0413   Date: 15/11/2026"];
  out["garment-inconsistent-total.pdf"] = await save(await textPdf([{ l: bad }]));
  const scanned = await PDFDocument.create(); await addScan(scanned, GARMENT); out["garment-scanned.pdf"] = await save(scanned);
  const stamped = await PDFDocument.create(); await addScan(stamped, CAP, "Scanned copy p1"); out["cap-scanned-with-stamp.pdf"] = await save(stamped);
  const mixed = await textPdf([{ l: CAP, rows: CAP.rows.slice(0, 2), totals: null }]); await addScan(mixed, CAP); out["cap-mixed.pdf"] = await save(mixed);
  // Encrypted: a Standard security handler in the trailer (pdf-lib refuses to load it, like a locked bank/ERP export).
  const plain = (await save(await textPdf([{ l: CAP }]), true)).toString("latin1");
  out["cap-encrypted.pdf"] = Buffer.from(plain.replace(/trailer\n<<\n/, "trailer\n<<\n/Encrypt << /Filter /Standard /V 1 /R 2 /O <00> /U <00> /P -4 >>\n"), "latin1");
  out["corrupt.pdf"] = Buffer.concat([out["cap-text.pdf"].subarray(0, 900)]);
  out["not-a-pdf.pdf"] = Buffer.from("%PDF-1.7\nthis is not a document\n%%EOF");
  return out;
}

if (process.argv[1]?.endsWith("digital-invoice-fixtures.ts") && process.argv.includes("--write")) {
  void fixtures().then(all => { mkdirSync(FIXTURE_DIR, { recursive: true }); for (const [n, b] of Object.entries(all)) writeFileSync(`${FIXTURE_DIR}/${n}`, b); console.log(`WROTE ${Object.keys(all).length} fixtures`); });
}
