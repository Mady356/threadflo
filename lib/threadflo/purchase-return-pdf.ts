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
  function fact(label: string, value: string) {
    const rows = wrap(value, 336, 10);
    for (const [index, row] of rows.entries()) {
      room(14);
      if (!index) draw(label, left, y, 9, muted);
      draw(row, 210, y);
      y += 14;
    }
  }
  const columns = [
    { x: 34, w: 155, title: "ITEM / SIZE" },
    { x: 195, w: 72, title: "HSN" },
    { x: 272, w: 65, title: "QTY" },
    { x: 343, w: 100, title: "BASE VALUE" },
    { x: 451, w: 109, title: "INCL. GST" },
  ];
  function tableHeader() {
    room(24);
    band(20);
    for (const col of columns) draw(col.title, col.x + 2, y + 4, 8);
    y += 24;
  }
  line("threadflo", 11, muted);
  line("Purchase return", 23);
  line(intent.id, 9, muted);
  y += 8;
  if (plan.buyerName) fact("Return from", plan.buyerName);
  fact("Return to · supplier", plan.supplier);
  if (plan.reference) fact("Purchase entry", plan.reference);
  fact("Original supplier invoice", plan.invoice);
  fact("Purchase date", plan.date);
  fact("Return date", intent.date);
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
      currency(row.value.base),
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
  room(52);
  band(20);
  draw("TOTAL", left + 2, y + 4, 9);
  draw(currency(totals.total), 451, y + 4, 10);
  y += 27;
  fact(
    "Returned quantity",
    [...units]
      .map(([unit, qty]) => Number(qty.toFixed(3)) + " " + unit)
      .join(" · "),
  );
  fact("Return reason", intent.reason);
  y += 7;
  line("Tax summary", 12);
  for (const [key, label] of [
    ["base", "Base value"],
    ["cgst", "CGST"],
    ["sgst", "SGST"],
    ["igst", "IGST"],
    ["other", "Original rounding / adjustments"],
  ] as const) {
    if (key === "base" || totals[key]) fact(label, currency(totals[key]));
  }
  y += 8;
  room(49);
  band(43);
  draw("RETURN VALUE · INCLUDING GST", left + 8, y + 4, 8, muted);
  draw(currency(totals.total), left + 8, y + 17, 17);
  y += 52;
  line(amountInWords(totals.total));
  fact("Supplier credit note", creditStatus);
  fact("Accounting", accounting);
  y += 7;
  line(
    "The supplier credit note is tracked separately. The original purchase invoice remains unchanged.",
    9,
    muted,
  );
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
