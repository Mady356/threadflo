import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { purchaseReturnPDF } from "../lib/threadflo/purchase-return-pdf";

// Real fonts and PDF text extraction catch missing glyphs, amounts and rows at a page break.
async function main() {
  const fonts = new Set([
    "/fonts/threadflo/Manrope-PDF-Regular.ttf",
    "/fonts/threadflo/TiroDevanagariHindi-Regular.ttf",
  ]);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    assert(fonts.has(url), "Only local document fonts are expected");
    return new Response(new Uint8Array(await readFile("public" + url)));
  };
  try {
    const items = Array.from({ length: 40 }, (_, index) => ({
      id: String(index + 1),
      name: "Article " + (index + 1),
      unit: "pcs",
    }));
    const lines = items.map((item) => ({
      itemId: item.id,
      location: "warehouse",
      quantity: 1,
      credit: 105,
      note: "Inspect seam before dispatch",
      value: {
        base: 100,
        cgst: 2.5,
        sgst: 2.5,
        igst: 0,
        other: 0,
        total: 105,
        hsn: "6206",
        rate: 5,
      },
    }));
    const saved = {
      plan: {
        invoice: "INV-11",
        date: "2026-11-02",
        supplier: "Supplier",
        items,
        locations: [{ id: "warehouse", name: "Main Godown" }],
      },
      intent: {
        id: "RET-22",
        date: "2026-11-03",
        reason: "Return accepted",
        lines,
      },
    };
    const file = await purchaseReturnPDF(
      saved,
      "Queued",
      "Awaiting supplier credit note",
    );
    assert.equal(file.type, "application/pdf");
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      useSystemFonts: true,
    }).promise;
    try {
      assert(pdf.numPages > 1);
      const pages = [];
      for (let page = 1; page <= pdf.numPages; page++) {
        const content = await (await pdf.getPage(page)).getTextContent();
        const text = content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ");
        assert(text.includes("Page " + page + " of " + pdf.numPages));
        if (text.includes("Article ")) {
          for (const heading of ["HSN", "ORIG. RATE", "DISC.", "GST", "AMOUNT incl. GST"]) assert(text.includes(heading), "Repeated return table heading: " + heading);
        }
        pages.push(text);
      }
      const all = pages.join(" ");
      for (const expected of [
        "RET-22",
        "INV-11",
        "Article 40",
        "40 pcs",
        "₹4,200.00",
        "₹4,000.00",
        "₹100.00",
        "Awaiting supplier credit note",
      ])
        assert(
          all.includes(expected),
          "Missing saved return content: " + expected,
        );
    } finally {
      await pdf.destroy();
    }
    lines[0].value.base = NaN;
    await assert.rejects(
      purchaseReturnPDF(saved, "Queued", "Pending"),
      /saved return value is unavailable/,
    );
    console.log(
      "PASS multi-page purchase return PDF retained its final article, tax allocations, quantity, currency and page numbers.",
    );
  } finally {
    globalThis.fetch = previousFetch;
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
