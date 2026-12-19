import { amountInWords } from "./purchase-invoice";
import { loadFont } from "./purchase-share";
import type { purchaseReturnValue } from "./purchase-return-basis";

type ReturnValue = ReturnType<typeof purchaseReturnValue>;
type SavedReturn = {
  plan: {
    invoice: string;
    date: string;
    supplier: string;
    reference?: string;
    buyerName?: string;
    items: {
      id: string;
      name: string;
      code?: string;
      supplierCode?: string;
      unit?: string;
      originalRate?: number | string;
      originalDiscountPercent?: number | string;
    }[];
    locations: { id: string; name: string }[];
  };
  intent: {
    id: string;
    date: string;
    reason: string;
    lines: {
      itemId: string;
      location: string;
      quantity: number;
      colour?: string;
      size?: string;
      credit: number;
      value: ReturnValue;
      note?: string;
      unitIds?: string[];
    }[];
  };
};

const amountFields = ["base", "cgst", "sgst", "igst", "other", "total"] as const;

const currency = (value: number) =>
  "₹" +
  value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** The preview and share chooser use this same file, built from the saved return's tax allocation. */
export async function purchaseReturnPDF(
  display: SavedReturn,
  accounting: string,
  creditStatus: string,
) {
  const { plan, intent } = display;
  if (
    !intent.lines.length ||
    intent.lines.some(
      (line) =>
        !line.value ||
        amountFields.some((key) => !Number.isFinite(line.value[key])) ||
        !Number.isFinite(line.credit) ||
        !Number.isFinite(line.quantity),
    )
  )
    throw Error("The saved return value is unavailable.");
  await import("regenerator-runtime");
  const [{ PDFDocument, rgb }, { default: fontkit }, regularBytes, indicBytes] =
    await Promise.all([
      import("pdf-lib"),
      import("@pdf-lib/fontkit"),
      loadFont("/fonts/threadflo/Manrope-PDF-Regular.ttf"),
      loadFont("/fonts/threadflo/TiroDevanagariHindi-Regular.ttf"),
    ]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const normal = await pdf.embedFont(regularBytes, {
      features: { calt: false, liga: false, clig: false },
    }),
    indic = await pdf.embedFont(indicBytes);
  const ink = rgb(0.1, 0.1, 0.18),
    muted = rgb(0.4, 0.38, 0.43),
    soft = rgb(0.89, 0.91, 0.94);
  const font = (text: string) =>
    /[\u0900-\u097f]/.test(text) ? indic : normal;
  const left = 34,
    right = 561,
    bottom = 786;
  let page = pdf.addPage([595, 842]),
    y = 34;
  function draw(text: string, x: number, top: number, size = 10, colour = ink) {
    page.drawText(text, {
      x,
      y: 842 - top - size,
      size,
      font: font(text),
      color: colour,
    });
  }
  function band(height: number) {
    page.drawRectangle({
      x: left,
      y: 842 - y - height,
      width: right - left,
      height,
      color: soft,
    });
  }
  function room(height: number) {
    if (y + height <= bottom) return;
    page = pdf.addPage([595, 842]);
    y = 34;
  }
  function wrap(text: string, width: number, size: number) {
    const lines: string[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let current = "";
      for (const word of paragraph.split(/(\s+)/)) {
        if (
          current &&
          font(current + word).widthOfTextAtSize(current + word, size) > width
        ) {
          lines.push(current.trimEnd());
          current = "";
        }
        for (const char of word) {
          if (
            current &&
            font(current + char).widthOfTextAtSize(current + char, size) > width
          ) {
            lines.push(current.trimEnd());
            current = "";
          }
          current += char;
        }
      }
      lines.push(current.trimEnd());
    }
    return lines;
  }
  function line(text: string, size = 10, colour = ink) {
    for (const row of wrap(text, right - left, size)) {
      room(size + 5);
      draw(row, left, y, size, colour);
      y += size + 5;
    }
  }
  function columnsOfText(first: string[], second: string[]) {
    const sides = [first, second].map(entries => entries.flatMap(entry => wrap(entry, 251, 9)));
    for (let i = 0; i < Math.max(sides[0].length, sides[1].length); i++) {
      room(14);
      if (sides[0][i]) draw(sides[0][i], left, y, 9);
      if (sides[1][i]) draw(sides[1][i], 307, y, 9);
      y += 14;
    }
  }
  const columns = [
    { x: left, w: 154, title: "ITEM / SIZE" },
    { x: 188, w: 48, title: "HSN" },
    { x: 236, w: 45, title: "QTY" },
    { x: 281, w: 76, title: "ORIG. RATE" },
    { x: 357, w: 45, title: "DISC." },
    { x: 402, w: 45, title: "GST" },
    { x: 447, w: 114, title: "AMOUNT incl. GST" },
  ];
  function tableHeader() {
    room(24);
    band(20);
    for (const col of columns) draw(col.title, col.x + 2, y + 4, 8);
    y += 24;
  }
  line("threadflo", 11, muted);
  line("Purchase return", 23);
  y += 8;
  columnsOfText(
    ["RETURN TO · SUPPLIER", plan.supplier, ...(plan.buyerName ? ["Return from · " + plan.buyerName] : [])],
    [
      ...(plan.reference ? ["Purchase entry     " + plan.reference] : []),
      "Supplier invoice     " + plan.invoice,
      "Purchase date     " + plan.date,
      "Return date     " + intent.date,
      "Return reference     " + intent.id,
    ],
  );
  y += 8;
  tableHeader();
  const totals = { base: 0, cgst: 0, sgst: 0, igst: 0, other: 0, total: 0 };
  const units = new Map<string, number>();
  for (const row of intent.lines) {
    const item = plan.items.find((it) => it.id === row.itemId);
    const unit = item?.unit || "units";
    const place = plan.locations.find((loc) => loc.id === row.location)?.name;
    const title = [
      item?.supplierCode || item?.code,
      item?.name,
      [row.colour, row.size].filter(Boolean).join(" / "),
      place,
      row.note,
    ]
      .filter(Boolean)
      .join("\n");
    const values = [
      title || "Original item",
      row.value.hsn || "—",
      row.quantity + " " + unit,
      item?.originalRate != null && item.originalRate !== "" && Number.isFinite(Number(item.originalRate)) ? currency(Number(item.originalRate)) : "—",
      item?.originalDiscountPercent != null && item.originalDiscountPercent !== "" ? item.originalDiscountPercent + "%" : "—",
      row.value.rate + "%",
      currency(row.credit),
    ];
    for (const key of amountFields)
      totals[key] += row.value[key];
    units.set(unit, (units.get(unit) || 0) + row.quantity);
    const cells = values.map((value, i) => wrap(value, columns[i].w - 4, 9));
    for (let i = 0; i < Math.max(...cells.map((cell) => cell.length)); i++) {
      if (y + 15 > bottom) {
        room(20);
        tableHeader();
      }
      cells.forEach((cell, j) => {
        if (cell[i]) draw(cell[i], columns[j].x + 2, y, 9);
      });
      y += 13;
    }
    y += 6;
  }
  const returnedQuantity = [...units].map(([unit, qty]) => Number(qty.toFixed(3)) + " " + unit).join(" · ");
  const quantityLines = wrap(returnedQuantity, 199, 9);
  const totalLines = wrap(currency(totals.total), 108, 10);
  const totalHeight = 10 + Math.max(quantityLines.length, totalLines.length) * 14;
  room(totalHeight + 6);
  band(totalHeight);
  draw("TOTAL", left + 2, y + 4, 9);
  quantityLines.forEach((text, i) => draw(text, 236, y + 4 + i * 14, 9));
  totalLines.forEach((text, i) => draw(text, 449, y + 4 + i * 14, 10));
  y += totalHeight + 10;
  const taxes = [
    ["Base value", totals.base], ["CGST", totals.cgst], ["SGST", totals.sgst],
    ["IGST", totals.igst], ["Original rounding / adjustments", totals.other],
  ] as const;
  columnsOfText(
    ["RETURN REASON", intent.reason, "", "AMOUNT IN WORDS", amountInWords(totals.total)],
    ["TAX SUMMARY", ...taxes.filter(([label, value]) => label === "Base value" || value !== 0).map(([label, value]) => label + "     " + currency(value))],
  );
  room(52);
  page.drawRectangle({ x: 302, y: 842 - y - 43, width: right - 302, height: 43, color: soft });
  draw("RETURN VALUE · INCLUDING GST", 309, y + 4, 8, muted);
  draw(currency(totals.total), 309, y + 17, 17);
  y += 51;
  columnsOfText(
    ["ORIGINAL PURCHASE", [...new Set([plan.reference, plan.invoice].filter(Boolean))].join(" · ")],
    ["Supplier credit note     " + creditStatus, "Accounting     " + accounting],
  );
  const returnedIds = [...new Set(intent.lines.flatMap(row => row.unitIds || []))];
  if (returnedIds.length) {
    y += 6;
    line("Returned piece identifiers", 9, muted);
    line(returnedIds.join(" · "), 9);
  }
  y += 7;
  line("Generated by Threadflo · The original purchase invoice remains unchanged.", 9, muted);
  const pages = pdf.getPages();
  pages.forEach((p, i) =>
    p.drawText(
      `Threadflo · Purchase return · Page ${i + 1} of ${pages.length}`,
      { x: left, y: 24, size: 8, font: normal, color: muted },
    ),
  );
  return new File(
    [new Uint8Array(await pdf.save())],
    `Threadflo-purchase-return-record-${intent.id}.pdf`,
    { type: "application/pdf" },
  );
}
