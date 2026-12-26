import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { documentFont } from "./job-slip";
export type ProductionReceiptModel = {
  reference: string;
  issue: string;
  date: string;
  worker: string;
  store: string;
  lines: {
    name: string;
    kind: string;
    quantity: number;
    unit: string;
    destinations: string[];
  }[];
};
/** Original receipt quantities only. No current catalogue values, cumulative
 * usage, customer pricing, cost, payable or payment is exported. */
export async function productionReceiptPdf(
  model: ProductionReceiptModel,
  origin: string,
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(
      await documentFont(
        origin,
        "/fonts/threadflo/Manrope-Receipt-Regular.ttf",
      ),
    ),
    bold = await pdf.embedFont(
      await documentFont(
        origin,
        "/fonts/threadflo/Manrope-Receipt-SemiBold.ttf",
      ),
    );
  pdf.setTitle(`Job receipt ${model.reference}`);
  pdf.setCreator("Threadflo");
  const W = 420,
    H = 595,
    M = 28,
    ink = rgb(26 / 255, 26 / 255, 46 / 255),
    muted = rgb(104 / 255, 95 / 255, 109 / 255),
    border = rgb(229 / 255, 222 / 255, 231 / 255);
  let page = pdf.addPage([W, H]),
    y = H - M;
  function text(value: string, size = 10, quiet = false) {
    const face = size >= 11 ? bold : font;
    const lines: string[] = [];
    let line = "";
    for (const char of value) {
      if (
        char === "\n" ||
        (line && face.widthOfTextAtSize(line + char, size) > W - 2 * M)
      ) {
        lines.push(line);
        line = "";
      }
      if (char !== "\n") line += char;
    }
    if (line) lines.push(line);
    for (const line of lines) {
      if (y < size + M + 20) {
        page = pdf.addPage([W, H]);
        y = H - M;
      }
      page.drawText(line, {
        x: M,
        y: y - size,
        size,
        font: face,
        color: quiet ? muted : ink,
      });
      y -= size + 6;
    }
  }
  const rule = () => {
    y -= 5;
    page.drawLine({
      start: { x: M, y },
      end: { x: W - M, y },
      thickness: 0.6,
      color: border,
    });
    y -= 13;
  };
  text(model.store, 13);
  text("JOB RECEIVE", 10, true);
  text(model.reference, 15);
  rule();
  text(`Job Issue ${model.issue}`);
  text(`Karigar ${model.worker}`);
  text(`Received ${model.date}`);
  rule();
  for (const [kind, title] of [
    ["transformed", "Finished / changed items"],
    ["unchanged", "Materials came back"],
    ["consumed", "Materials used"],
    ["lost", "Lost or spoiled"],
  ]) {
    const rows = model.lines.filter((line) => line.kind === kind);
    if (!rows.length) continue;
    text(title, 11);
    for (const line of rows) {
      text(`${line.name} - ${line.quantity} ${line.unit}`);
      if (line.destinations.length)
        text(`Received at ${line.destinations.join(", ")}`, 9, true);
    }
    rule();
  }
  text(
    "A copy of the original recorded receipt. Reprinting does not receive stock again.",
    8,
    true,
  );
  pdf.getPages().forEach((page, index) =>
    page.drawText(`${model.reference} - ${index + 1}/${pdf.getPageCount()}`, {
      x: M,
      y: 14,
      size: 7,
      font,
      color: muted,
    }),
  );
  return pdf.save();
}
