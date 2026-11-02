const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const root = path.join(__dirname, "..", "public", "design-review-assets");
fs.mkdirSync(root, { recursive: true });
async function main() {
  fs.copyFileSync(
    require.resolve("pdfjs-dist/build/pdf.min.mjs"),
    path.join(root, "pdf.min.mjs"),
  );
  fs.copyFileSync(
    require.resolve("pdfjs-dist/build/pdf.worker.min.mjs"),
    path.join(root, "pdf.worker.min.mjs"),
  );
  for (const n of [1, 2]) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1190" height="1684" viewBox="0 0 595 842"><rect width="595" height="842" fill="#fffdf9"/><g font-family="Arial,sans-serif" fill="#3D372F"><path d="M42 48H553" stroke="#17452F" stroke-width="3"/><text x="42" y="85" font-size="23" font-weight="700">RAJDEEP TEXTILES</text><text x="42" y="108" font-size="10">18 Textile Market, Pune, Maharashtra</text><text x="42" y="128" font-size="10">GSTIN 27ABCDE1234F1Z5</text><text x="42" y="169" font-size="16" font-weight="700">SUPPLIER INVOICE · RT-3092</text><text x="42" y="194" font-size="11">29 October 2026 · Bill to Palki Textiles</text><text x="42" y="218" font-size="9" fill="#8A6A28">FICTIONAL SOURCE DOCUMENT FOR LOCAL DESIGN REVIEW</text>${n === 1 ? `<path d="M42 245H553M42 276H553M42 340H553" stroke="#E4D9C8"/><text x="42" y="264" font-size="10">DESCRIPTION / ARTICLE</text><text x="350" y="264" font-size="10">QTY</text><text x="406" y="264" font-size="10">RATE</text><text x="487" y="264" font-size="10">AMOUNT</text><text x="42" y="306" font-size="12">Banarasi dupatta · 0405 · Rose</text><text x="350" y="306" font-size="11">5 pcs</text><text x="406" y="306" font-size="11">1,400</text><text x="487" y="306" font-size="11">7,000</text><text x="340" y="382" font-size="11">Taxable amount</text><text x="487" y="382" font-size="11">7,000</text><text x="340" y="408" font-size="11">CGST 2.5%</text><text x="487" y="408" font-size="11">175</text><text x="340" y="434" font-size="11">SGST 2.5%</text><text x="487" y="434" font-size="11">175</text><path d="M330 452H553" stroke="#E4D9C8"/><text x="340" y="480" font-size="15" font-weight="700">TOTAL INR</text><text x="480" y="480" font-size="15" font-weight="700">7,350</text>` : `<text x="42" y="280" font-size="15" font-weight="700">Terms &amp; delivery notes</text><text x="42" y="315" font-size="11">5 Rose Banarasi dupattas supplied under article 0405.</text><text x="42" y="343" font-size="11">This is the second original page of the fictional supplier bill.</text><text x="42" y="371" font-size="11">The source file is retained independently of Threadflo receipts.</text><text x="42" y="399" font-size="11">No real supplier, payment, shipment or tax transaction exists.</text>`}<text x="42" y="754" font-size="9" fill="#776F63">Source fixture · supplier-issued example · not a Threadflo receiving summary</text><text x="42" y="779" font-size="9" fill="#776F63">Page ${n} of 2 · RT-3092</text></g></svg>`;
    const milan = svg
      .replaceAll("RAJDEEP TEXTILES", "MILAN TEXTILES")
      .replaceAll("RT-3092", "MT/2811")
      .replaceAll("29 October 2026", "1 November 2026")
      .replaceAll("7,000", "14,600")
      .replaceAll("175", "365")
      .replaceAll("7,350", "15,330")
      .replaceAll(
        "Banarasi dupatta · 0405 · Rose",
        "Cotton fabric + blue kurtas",
      )
      .replaceAll("5 pcs", "20 m + 12 pcs")
      .replaceAll("1,400", "Reviewed rates")
      .replaceAll(
        "5 Rose Banarasi dupattas supplied under article 0405.",
        "20 m cotton fabric and 12 blue kurtas billed.",
      );
    await sharp(Buffer.from(milan))
      .png()
      .toFile(path.join(root, `milan-page-${n}.png`));
    await sharp(Buffer.from(svg))
      .png()
      .toFile(path.join(root, `supplier-page-${n}.png`));
  }
  console.log("Prepared local invoice sources and PDF renderer.");
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
