import { loadFont } from "./purchase-share";
/** Genuine linked operational record, never labeled an original supplier invoice. */
export async function purchaseLinkedPDF(
  title: string,
  id: string,
  rows: readonly [string, string][],
) {
  await import("regenerator-runtime");
  const [{ PDFDocument, rgb }, { default: fontkit }] = await Promise.all([
    import("pdf-lib"),
    import("@pdf-lib/fontkit"),
  ]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(
    await loadFont("/fonts/threadflo/Manrope-PDF-Regular.ttf"), {features:{calt:false,liga:false,clig:false}},
  );
  let page = pdf.addPage([595, 842]),
    y = 792;
  function text(value: string, size = 11) {
    const words = value.split(/\s+/),
      lines: string[] = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) > 495 && line) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    lines.push(line);
    for (const row of lines) {
      if (y < 65) {
        page = pdf.addPage([595, 842]);
        y = 792;
      }
      page.drawText(row, { x: 50, y, font, size, color: rgb(0.1, 0.1, 0.18) });
      y -= size + 8;
    }
  }
  text("threadflo", 18);
  text(title, 22);
  text(`Record ${id}`, 10);
  y -= 16;
  for (const [label, value] of rows) {
    text(label, 10);
    text(value, 12);
    y -= 10;
  }
  text(
    "Linked to the original purchase. This document does not replace the supplier invoice or confirm a cash refund.",
    9,
  );
  return new File(
    [new Uint8Array(await pdf.save())],
    `Threadflo-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${id}.pdf`,
    { type: "application/pdf" },
  );
}
