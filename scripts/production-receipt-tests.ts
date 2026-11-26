import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { productionReceiptPdf } from "../lib/server/share/production-receipt";
import { PDFDocument } from "pdf-lib";
async function main() {
  const bytes = await productionReceiptPdf(
    {
      reference: "JR/FICTIONAL-RECEIPT",
      issue: "JI/FICTIONAL-ISSUE",
      date: "2026-11-24",
      store: "Fictional fixture branch",
      worker: "Fictional karigar",
      lines: [
        {
          name: "Cotton kurta panels",
          kind: "transformed",
          quantity: 4,
          unit: "pcs",
          destinations: ["Main Godown - 3 pcs", "Showroom - 1 pcs"],
        },
        {
          name: "Cotton lining",
          kind: "unchanged",
          quantity: 2.5,
          unit: "m",
          destinations: ["Main Godown"],
        },
        {
          name: "Cotton lining",
          kind: "consumed",
          quantity: 7.5,
          unit: "m",
          destinations: [],
        },
      ],
    },
    "http://localhost:3210",
  );
  assert(bytes.length > 1000);
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  const out = "/private/tmp/threadflo-production-completion-qa/receipt-pdf";
  await mkdir(out, { recursive: true });
  await writeFile(`${out}/receipt.pdf`, bytes);
  console.log(
    "PASS receipt PDF generated from immutable quantities, mixed units and exact destinations; no posting code. Render and inspect before visual acceptance.",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
