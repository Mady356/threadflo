import { PDFDocument, rgb } from "pdf-lib";
// Fontkit's Indic shaping engine requires the already-installed generator
// runtime. Latin-only documents do not exercise this path.
import "regenerator-runtime/runtime";
import fontkit from "@pdf-lib/fontkit";
import type { CollectionDocument } from "@/lib/threadflo/sales-visit";
import { invoiceDate } from "@/lib/threadflo/sales-invoice-display";
import { documentFont } from "./job-slip";

export function salesReceiptLines(receipt: CollectionDocument) {
  const money = (n: number) =>
    `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return [
    receipt.snapshot.issuer || "Business name not recorded",
    "PAYMENT RECEIPT",
    receipt.reference,
    invoiceDate(receipt.accounting_date),
    `Received from: ${receipt.snapshot.customer || "Walk-in"}`,
    `Applied to: ${receipt.snapshot.invoice || "Linked sales invoice"}`,
    ...receipt.snapshot.methods.map(
      (p) =>
        `${p.mode}: ${money(p.amount)}${p.reference ? ` · Reference ${p.reference}` : ""}`,
    ),
    `Amount received: ${money(receipt.amount)}`,
    `Outstanding before: ${money(receipt.due_before)}`,
    `Outstanding after this receipt: ${money(receipt.due_after)}`,
    ...(receipt.snapshot.location
      ? [`Receiving location: ${receipt.snapshot.location}`]
      : []),
    `Recorded by: ${receipt.snapshot.recordedBy || "Staff-recorded"}`,
    "Staff-recorded funds; not provider-verified.",
    "Acknowledges funds received; not a tax sales invoice or goods handover.",
  ];
}
/** A receipt is a read-only rendering of its committed snapshot, not a new bill. */
export async function salesReceiptPdf(
  receipt: CollectionDocument,
  origin: string,
) {
  const pdf = await PDFDocument.create();
  // Full embedding is intentional: the installed PDF/fontkit subsetter drops
  // composite outlines (even though extracted Unicode still looks correct).
  // Never trade readable names/references for a smaller receipt.
  pdf.registerFontkit(fontkit);
  const fontBytes = await documentFont(
      origin,
      "/fonts/threadflo/Manrope-VariableFont.ttf",
    ),
    parsed = fontkit.create(fontBytes);
  const font = await pdf.embedFont(fontBytes);
  const fallbackBytes = await documentFont(
      origin,
      "/fonts/threadflo/TiroDevanagariHindi-Regular.ttf",
    ),
    fallbackParsed = fontkit.create(fallbackBytes);
  const fallback = await pdf.embedFont(fallbackBytes);
  const runs = (text: string) => {
    const result: { font: typeof font; text: string }[] = [];
    for (const char of text) {
      const code = char.codePointAt(0)!;
      const selected = parsed.hasGlyphForCodePoint(code) ? font : fallback;
      if (selected === fallback && !fallbackParsed.hasGlyphForCodePoint(code))
        throw Error(
          "The recorded receipt text needs an additional document font.",
        );
      const previous = result[result.length - 1];
      if (previous?.font === selected) previous.text += char;
      else result.push({ font: selected, text: char });
    }
    return result;
  };
  const width = (text: string, size: number) =>
    runs(text).reduce(
      (sum, run) => sum + run.font.widthOfTextAtSize(run.text, size),
      0,
    );
  let page = pdf.addPage([595, 842]),
    y = 800;
  const draw = (row: string, size: number) => {
    if (y < size + 40) {
      page = pdf.addPage([595, 842]);
      y = 800;
    }
    let x = 40;
    for (const run of runs(row)) {
      page.drawText(run.text, {
        x,
        y,
        size,
        font: run.font,
        color: rgb(0.102, 0.102, 0.18),
      });
      x += run.font.widthOfTextAtSize(run.text, size);
    }
    y -= size + 8;
  };
  for (const [index, value] of salesReceiptLines(receipt).entries()) {
    const size = index === 0 ? 19 : index === 2 ? 17 : 11;
    let row = "";
    for (const char of value.replace(/[\r\n\t]/g, " ")) {
      if (width(row + char, size) > 515) {
        draw(row, size);
        row = "";
      }
      row += char;
    }
    if (row) {
      draw(row, size);
      y -= 6;
    }
  }
  pdf.setTitle(`Payment receipt ${receipt.reference}`);
  return pdf.save();
}
