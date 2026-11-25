import "regenerator-runtime/runtime";
import fontkit from "@pdf-lib/fontkit";
import {
  PDFDocument, PDFHexString, PDFName, PDFOperator, PDFOperatorNames,
  degrees, drawText, popGraphicsState, pushGraphicsState, rgb,
} from "pdf-lib";
import { documentFont } from "./job-slip";
import {
  custodyWorkerReceiptRows,
  type CustodyWorkerReceipt,
} from "@/lib/threadflo/sales-custody-worker-receipt";

/** A read-only A5 copy of the committed custody issue. No current master,
 * service quote, stock identity, fresh number, or financial event is generated. */
export async function customerCustodyWorkerPdf(
  receipt: CustodyWorkerReceipt,
  origin: string,
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regularBytes, boldBytes, indicBytes] = await Promise.all([
    documentFont(origin, "/fonts/threadflo/Manrope-Receipt-Regular.ttf"),
    documentFont(origin, "/fonts/threadflo/Manrope-Receipt-SemiBold.ttf"),
    documentFont(origin, "/fonts/threadflo/TiroDevanagariHindi-Regular.ttf"),
  ]);
  const latin = fontkit.create(regularBytes), indic = fontkit.create(indicBytes);
  const options = { features: { calt: false, liga: false, clig: false } };
  const [regular, bold, fallback] = await Promise.all([
    pdf.embedFont(regularBytes, options), pdf.embedFont(boldBytes, options),
    pdf.embedFont(indicBytes),
  ]);
  const ink = rgb(0.102, 0.102, 0.18), margin = 28, width = 420, height = 595;
  const runs = (value: string, strong: boolean) => {
    const result: { text: string; font: typeof regular }[] = [];
    for (const char of value) {
      const code = char.codePointAt(0)!, font = latin.hasGlyphForCodePoint(code)
        ? strong ? bold : regular : fallback;
      if (font === fallback && !indic.hasGlyphForCodePoint(code))
        throw Error("The saved worker receipt needs an additional document font.");
      const previous = result[result.length - 1];
      if (previous?.font === font) previous.text += char;
      else result.push({ text: char, font });
    }
    return result;
  };
  const textWidth = (value: string, size: number, strong: boolean) =>
    runs(value, strong).reduce((sum, run) => sum + (run.font === fallback
      ? indic.layout(run.text).positions.reduce((n, p) => n + p.xAdvance, 0) * size / indic.unitsPerEm
      : run.font.widthOfTextAtSize(run.text, size)), 0);
  let page = pdf.addPage([width, height]), y = height - margin;
  const draw = (value: string, size: number, strong: boolean) => {
    if (y < margin + size + 18) { page = pdf.addPage([width, height]); y = height - margin; }
    let x = margin;
    for (const run of runs(value, strong)) {
      if (run.font !== fallback) {
        page.drawText(run.text, { x, y: y - size, size, font: run.font, color: ink });
        x += run.font.widthOfTextAtSize(run.text, size);
        continue;
      }
      const layout = indic.layout(run.text), scale = size / indic.unitsPerEm;
      const key = page.node.newFontDictionary("CustodyIndic", fallback.ref);
      page.pushOperators(pushGraphicsState(),
        PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
          PDFName.of("Span"), pdf.context.obj({ ActualText: PDFHexString.fromText(run.text) }).toString(),
        ]));
      for (const [i, glyph] of layout.glyphs.entries()) {
        const p = layout.positions[i];
        page.pushOperators(...drawText(PDFHexString.of(glyph.id.toString(16).padStart(4, "0")), {
          x: x + p.xOffset * scale, y: y - size + p.yOffset * scale, size, font: key,
          color: ink, rotate: degrees(0), xSkew: degrees(0), ySkew: degrees(0),
        }));
        x += p.xAdvance * scale;
      }
      page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent), popGraphicsState());
    }
    y -= size + 7;
  };
  for (const row of custodyWorkerReceiptRows(receipt)) {
    const size = row.size || 11, strong = Boolean(row.strong);
    // Grapheme wrapping keeps long recorded references/Indic marks intact.
    for (const paragraph of row.text.replace(/[\r\t]/g, " ").split("\n")) {
      let line = "";
      for (const word of paragraph.match(/\S+\s*|\s+/gu) || []) {
        if (line && textWidth(line + word, size, strong) > width - margin * 2) {
          draw(line.trimEnd(), size, strong); line = "";
        }
        // Normal words stay whole; unusually long immutable references still
        // wrap safely without dropping glyphs or rewriting the saved value.
        for (const { segment } of new Intl.Segmenter("und", { granularity: "grapheme" }).segment(word)) {
          if (!line && /^\s+$/u.test(segment)) continue;
          if (line && textWidth(line + segment, size, strong) > width - margin * 2) {
            draw(line, size, strong); line = "";
          }
          line += segment;
        }
      }
      if (line) draw(line, size, strong);
    }
    y -= 7;
  }
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(`${receipt.reference} · ${i + 1}/${pages.length}`, {
    x: margin, y: 14, size: 7, font: regular, color: ink,
  }));
  pdf.setTitle(`Customer-property worker receipt ${receipt.reference}`);
  pdf.setCreator("Threadflo");
  pdf.setCreationDate(new Date(receipt.issuedAt));
  pdf.setModificationDate(new Date(receipt.issuedAt));
  return pdf.save();
}
