import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  degrees,
  drawText,
  popGraphicsState,
  pushGraphicsState,
  rgb,
} from "pdf-lib";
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
  return salesRecordPdf(salesReceiptLines(receipt), `Payment receipt ${receipt.reference}`, origin);
}

export async function salesRecordPdf(lines: string[], title: string, origin: string) {
  const pdf = await PDFDocument.create();
  // Full embedding is intentional: the installed PDF/fontkit subsetter drops
  // composite outlines (even though extracted Unicode still looks correct).
  // Never trade readable names/references for a smaller receipt.
  pdf.registerFontkit(fontkit);
  // PDF readers do not select the browser's variable-font weight axis. These
  // deterministic instances of the existing OFL font retain its real400/600
  // outlines, rather than silently rendering every receipt at default200.
  const [fontBytes, headingBytes, fallbackBytes] = await Promise.all([
    documentFont(origin, "/fonts/threadflo/Manrope-Receipt-Regular.ttf"),
    documentFont(origin, "/fonts/threadflo/Manrope-Receipt-SemiBold.ttf"),
    documentFont(origin, "/fonts/threadflo/TiroDevanagariHindi-Regular.ttf"),
  ]);
  const parsed = fontkit.create(fontBytes),
    fallbackParsed = fontkit.create(fallbackBytes);
  const [font, heading, fallback] = await Promise.all([
    // Optional Latin substitutions (e.g. uppercase contextual hyphens) are
    // absent from pdf-lib's full-font width/CMap table. Keep recorded references
    // literal, measurable and extractable rather than using a default CID width.
    pdf.embedFont(fontBytes, {
      features: { calt: false, liga: false, clig: false },
    }),
    pdf.embedFont(headingBytes, {
      features: { calt: false, liga: false, clig: false },
    }),
    pdf.embedFont(fallbackBytes),
  ]);
  const runs = (text: string, emphasis = false) => {
    const result: { font: typeof font; text: string }[] = [];
    for (const char of text) {
      const code = char.codePointAt(0)!;
      const selected = parsed.hasGlyphForCodePoint(code)
        ? emphasis
          ? heading
          : font
        : fallback;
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
  const width = (text: string, size: number, emphasis: boolean) =>
    runs(text, emphasis).reduce(
      (sum, run) =>
        sum +
        (run.font === fallback
          ? (fallbackParsed
              .layout(run.text)
              .positions.reduce((n, p) => n + p.xAdvance, 0) *
              size) /
            fallbackParsed.unitsPerEm
          : run.font.widthOfTextAtSize(run.text, size)),
      0,
    );
  let page = pdf.addPage([595, 842]),
    y = 800;
  const draw = (row: string, size: number, emphasis: boolean) => {
    if (y < size + 40) {
      page = pdf.addPage([595, 842]);
      y = 800;
    }
    let x = 40;
    for (const run of runs(row, emphasis)) {
      if (run.font === fallback) {
        // Indic glyphs need their shaped mark offsets/advances. drawText ignores
        // those positions, and the subsetter drops composite outlines. Draw the
        // full-font shaped glyphs at explicit positions and retain the original
        // Unicode as ActualText for copying/search/accessibility.
        const layout = fallbackParsed.layout(run.text),
          scale = size / fallbackParsed.unitsPerEm;
        const key = page.node.newFontDictionary("ReceiptIndic", fallback.ref);
        page.pushOperators(
          pushGraphicsState(),
          PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
            PDFName.of("Span"),
            pdf.context
              .obj({ ActualText: PDFHexString.fromText(run.text) })
              .toString(),
          ]),
        );
        for (const [i, glyph] of layout.glyphs.entries()) {
          const position = layout.positions[i];
          page.pushOperators(
            ...drawText(
              PDFHexString.of(glyph.id.toString(16).padStart(4, "0")),
              {
                x: x + position.xOffset * scale,
                y: y + position.yOffset * scale,
                size,
                font: key,
                color: rgb(0.102, 0.102, 0.18),
                rotate: degrees(0),
                xSkew: degrees(0),
                ySkew: degrees(0),
              },
            ),
          );
          x += position.xAdvance * scale;
        }
        page.pushOperators(
          PDFOperator.of(PDFOperatorNames.EndMarkedContent),
          popGraphicsState(),
        );
        continue;
      }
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
  for (const [index, value] of lines.entries()) {
    const size = index === 0 ? 19 : index === 2 ? 17 : 11;
    const emphasis = index === 0 || index === 2;
    let row = "";
    for (const { segment: char } of new Intl.Segmenter("und", {
      granularity: "grapheme",
    }).segment(value.replace(/[\r\n\t]/g, " "))) {
      if (width(row + char, size, emphasis) > 515) {
        draw(row, size, emphasis);
        row = "";
      }
      row += char;
    }
    if (row) {
      draw(row, size, emphasis);
      y -= 6;
    }
  }
  pdf.setTitle(title);
  return pdf.save();
}
