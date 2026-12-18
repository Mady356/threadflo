import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import gold from "../../docs/release/ai-pilot-acceptance/invoice-gold.json";
import { pdfInvoiceSource } from "../../lib/server/invoice-worker";

type Profile = typeof gold.profiles[number];
const seller = "Northstar Sample Supplies";
const totalLabels = ["Subtotal", "Total discount", "Freight", "Packing", "Total GST", "Rounding", "Invoice total"];

function makePage(profile: Profile, id: string, date: string, page: number, count: number) {
  const text = [
    seller, "Synthetic purchase tax invoice", "Buyer: Juniper Sample Store",
    `Invoice: ${id}     Date: ${date}     Currency: INR`, `Page ${page} of ${count}`, "",
    "Code | Description | Qty | Unit | Rate | Discount | GST% | Tax | Amount",
  ];
  const rowsPerPage = Math.ceil(profile.lines.length / count);
  for (const row of profile.lines.slice((page - 1) * rowsPerPage, page * rowsPerPage)) {
    const fields = [...row];
    if (profile.ambiguous) fields[2] = "3 or 8";
    text.push(fields.map(value => value ?? "").join(" | "));
  }
  if (page < count) return [...text, "", "Goods table continues on the next page."];
  text.push("");
  for (const [index, amount] of profile.totals.entries()) {
    if (amount != null) text.push(`${totalLabels[index]}    ${amount.toFixed(2)}`);
  }
  for (const [label, taxable, rate, tax] of profile.charges ?? []) text.push(`${label} tax detail    ${taxable} at ${rate}%    GST ${tax}`);
  return [...text, ...profile.tax ?? []];
}

function raster(lines: string[], format: string) {
  const pen = format === "handwritten-simulation";
  const poor = format === "poor-photo";
  const xml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const labels = lines.map((value, i) => {
    const x = pen ? 50 + (i * 3 % 11) : 54;
    const y = 92 + i * 29;
    return `<text x="${x}" y="${y}" transform="rotate(${pen ? (i % 5 - 2) * .6 : 0},${x},${y})">${xml(value)}</text>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="980" height="810">
    <defs><linearGradient id="paper"><stop stop-color="#a89b86"/><stop offset=".48" stop-color="#f7f4e7"/><stop offset="1" stop-color="#d7c8af"/></linearGradient></defs>
    <rect width="980" height="810" fill="#544d48"/>
    <g transform="rotate(${poor ? -3 : 0},490,405)">
    <rect x="19" y="26" width="943" height="755" fill="${poor ? "url(#paper)" : "#fffdf5"}"/>
    <g xml:space="preserve" font-family="${pen ? "cursive" : "monospace"}" font-style="${pen ? "italic" : "normal"}" font-size="17" fill="#162438">${labels}</g>
    </g></svg>`;
  const image = sharp(Buffer.from(svg));
  return (poor ? image.blur(2.2).resize(625) : image).jpeg({ quality: poor ? 45 : 90 }).toBuffer();
}

async function main() {
  const output = process.argv[2];
  assert(output, "Supply a fixture output directory");
  await mkdir(output, { recursive: true });
  const documents = [];
  let index = 0;
  for (const profile of gold.profiles) {
    for (const format of profile.formats) {
      const seq = String(++index).padStart(2, "0");
      const id = `AI-PILOT-${seq}`;
      const date = `2026-11-${seq}`;
      const count = profile.pages ?? 1;
      const pages = Array.from({ length: count }, (_, i) => makePage(profile, id, date, i + 1, count));
      const sources: { name: string; sha256: string }[] = [];
      let preparationMs: number | null = null;
      let observedPath = "images";
      const write = async (name: string, bytes: Buffer) => {
        await writeFile(join(output, name), bytes);
        sources.push({ name, sha256: createHash("sha256").update(bytes).digest("hex") });
      };
      if (format === "digital" || format === "scanned" || format === "mixed-pdf") {
        const pdf = await PDFDocument.create();
        const fixed = new Date("2026-11-30T00:00:00Z");
        pdf.setCreationDate(fixed);
        pdf.setModificationDate(fixed);
        const font = await pdf.embedFont(StandardFonts.Courier);
        for (const [n, lines] of pages.entries()) {
          const page = pdf.addPage([650, 570]);
          if (format === "digital" || (format === "mixed-pdf" && n === 0)) {
            lines.forEach((line, i) => page.drawText(line, { x: 40, y: 520 - 19 * i, size: 10, font }));
          } else {
            const image = await pdf.embedJpg(await raster(lines, "printed"));
            page.drawImage(image, { x: 0, y: 16, width: 650, height: 537 });
          }
        }
        const bytes = Buffer.from(await pdf.save());
        await write(`${id}.pdf`, bytes);
        const start = performance.now();
        const prepared = await pdfInvoiceSource(bytes, id);
        preparationMs = Math.round((performance.now() - start) * 100) / 100;
        if (format === "digital") {
          observedPath = "pdf_text";
          assert.equal(prepared.mime, "text/plain");
          const text = prepared.bytes.toString().split(/=== Page \d+ of \d+ ===\n/).slice(1);
          assert.equal(text.length, count);
          pages.forEach((lines, n) => {
            for (const line of lines.filter(Boolean)) {
              assert(text[n].replace(/\s+/g, " ").includes(line.replace(/\s+/g, " ").trim()), `${id} page ${n + 1}: ${line}`);
            }
          });
        } else {
          observedPath = "pdf_visual";
          assert.equal(prepared.mime, "application/pdf");
          assert(prepared.bytes.equals(bytes), `${id} fallback bytes changed`);
        }
      } else {
        for (const [n, lines] of pages.entries()) await write(`${id}-page-${n + 1}.jpg`, await raster(lines, format));
      }
      documents.push({ id, profile: profile.id, format, date, supplier: seller, currency: "INR", sources, observedPath, preparationMs });
    }
  }
  assert.equal(documents.length, 24);
  const report = { documents, providerCalls: 0, inputTokens: null, outputTokens: null, externalAccuracy: null };
  await writeFile(join(output, "invoice-preparation.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ documents: index, pdfText: documents.filter(r => r.observedPath === "pdf_text").length, pdfVisual: documents.filter(r => r.observedPath === "pdf_visual").length, imageFixtures: documents.filter(r => r.observedPath === "images").length, providerCalls: 0 }));
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
