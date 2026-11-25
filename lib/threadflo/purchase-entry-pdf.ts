import { calculate, number, type VoucherDocument } from "./voucher-config";
import {
  amountInWords,
  hasPurchaseSource,
  invoiceInterstate,
  invoiceTaxSummary,
} from "./purchase-invoice";
import { receiptPartitions } from "./receipt-partitions";

/** D01 / 2387:8409. The supplier original and product photos remain separate
 * attachments. A4 coordinates are also the approved 595 × 842 document frame.
 * Pagination repeats table headings; no tenant data or generated PDF is cached. */
export async function purchaseEntryPdf(
  doc: VoucherDocument,
  manrope: ArrayBuffer,
  indic: ArrayBuffer,
  mediumBytes?: ArrayBuffer,
) {
  await import("regenerator-runtime");
  const [{ PDFDocument, rgb }, { default: fontkit }] = await Promise.all([
    import("pdf-lib"),
    import("@pdf-lib/fontkit"),
  ]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Contextual alternates change a hyphen glyph's Unicode mapping in some PDF
  // extractors. Disable them for literal supplier article/reference fidelity.
  const options = { features: { calt: false, liga: false, clig: false } };
  const normal = await pdf.embedFont(manrope, options),
    fallback = await pdf.embedFont(indic),
    medium = mediumBytes ? await pdf.embedFont(mediumBytes, options) : normal;
  const ink = rgb(26 / 255, 26 / 255, 46 / 255),
    muted = rgb(104 / 255, 95 / 255, 109 / 255),
    soft = rgb(226 / 255, 231 / 255, 239 / 255);
  const left = 35,
    width = 527,
    right = 562,
    bottom = 794,
    h = doc.h,
    t = calculate(doc, invoiceInterstate(doc)),
    inter = invoiceInterstate(doc);
  let page = pdf.addPage([595, 842]),
    y = 35;
  const money = (v: number) =>
    `₹${(Math.abs(v) < 0.005 ? 0 : v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const show = (key: string, defaultValue = "—") =>
    String(h[key] || defaultValue);
  const date = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Intl.DateTimeFormat("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(value + "T00:00:00Z"))
      : value;
  const font = (v: string) => (/[\u0900-\u097f]/.test(v) ? fallback : normal);
  function wrap(value: unknown, w: number, size: number) {
    const valueText = String(value ?? "—"),
      rows: string[] = [];
    for (const paragraph of valueText.split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/(\s+)/)) {
        if (
          line &&
          font(line + word).widthOfTextAtSize(line + word, size) > w
        ) {
          rows.push(line.trimEnd());
          line = "";
        }
        for (const c of word) {
          if (line && font(line + c).widthOfTextAtSize(line + c, size) > w) {
            rows.push(line);
            line = "";
          }
          line += c;
        }
      }
      rows.push(line.trimEnd());
    }
    return rows;
  }
  function text(
    value: unknown,
    x: number,
    top: number,
    w: number,
    size = 9,
    leading = 13,
    color = ink,
    align: "left" | "right" = "left",
  ) {
    const rows = wrap(value, w, size);
    rows.forEach((row, i) => {
      const f = /[\u0900-\u097f]/.test(row)
        ? fallback
        : size >= 12
          ? medium
          : normal;
      page.drawText(row, {
        x: align === "right" ? x + w - f.widthOfTextAtSize(row, size) : x,
        y: 842 - top - size - i * leading,
        size,
        font: f,
        color,
      });
    });
    return rows.length * leading;
  }
  function next() {
    page = pdf.addPage([595, 842]);
    y = 35;
    text("Purchase entry · continued", left, y, width, 12, 17);
    y += 29;
  }
  function ensure(height: number) {
    if (y + height > bottom) next();
  }
  function label(value: string, x: number, top: number, w: number) {
    return text(value, x, top, w, 8, 11, muted);
  }
  function band(top: number, height: number) {
    page.drawRectangle({
      x: left,
      y: 842 - top - height,
      width,
      height,
      color: soft,
    });
  }
  text("threadflo", left, y, 280, 10, 14);
  text("Purchase entry", left, y + 18, 280, 24, 34);
  text(
    `${show("vchr", doc.recordId || doc.id)} · Purchase entry`,
    left,
    y + 56,
    280,
    9,
    13,
    muted,
  );
  let by = y;
  by +=
    text("BILL TO / BUYING BUSINESS", 332, by, 230, 9, 13, muted, "right") + 3;
  for (const value of [
    h.buyer_name,
    h.buyer_address,
    [h.buyer_phone, h.buyer_gstin].filter(Boolean).join(" · "),
  ].filter(Boolean))
    by += text(value, 332, by, 230, 9, 13, muted, "right") + 3;
  y = Math.max(y + 69, by) + 12;
  const sy = y;
  label("SUPPLIER", left, y, 252);
  let supplierY = y + 14;
  supplierY += text(show("supplier_name"), left, supplierY, 252, 12, 17) + 3;
  for (const value of [
    h.supplier_address,
    h.supplier_phone ? `Phone: ${h.supplier_phone}` : "",
    h.supplier_gstin ? `GSTIN: ${h.supplier_gstin}` : "",
  ].filter(Boolean))
    supplierY += text(value, left, supplierY, 252);
  let refY = sy;
  const references: Array<[string, string]> = [
    ["Supplier invoice", show("bill_no")],
    ["Invoice date", date(show("date"))],
    ["Entry date", date(show("entry_date", show("date")))],
    [
      "Place of supply",
      `${show("pos", show("buyer_state"))} · ${inter ? "IGST" : "CGST + SGST"}`,
    ],
    ["Reverse charge", h.reverse ? "Yes" : "No"],
    ["Received at", show("received_at_name", "As allocated")],
    ["Agent", show("agent")],
    ["Payment terms", show("payment_terms")],
  ];
  for (const [key, value] of references) {
    const height =
      Math.max(wrap(key, 78, 9).length, wrap(value, 166, 9).length) * 13;
    text(key, 310, refY, 78);
    text(value, 396, refY, 166);
    refY += height;
  }
  y = Math.max(refY, supplierY) + 12;
  const widths = [183, 32, 40, 54, 38, 39, 93],
    xs = widths.map(
      (_, i) => left + widths.slice(0, i).reduce((a, b) => a + b, 0) + i * 8,
    );
  function tableHead() {
    ensure(38);
    band(y, 36);
    [
      "ITEM / VARIANTS",
      "HSN",
      "QTY",
      "RATE",
      "DISC",
      "GST",
      "AMOUNT\nincl. GST",
    ].forEach((v, i) =>
      text(v, xs[i], y + 7, widths[i], 8, 11, muted, i > 1 ? "right" : "left"),
    );
    y += 36;
  }
  tableHead();
  for (const line of t.lines) {
    const parts = receiptPartitions(line).filter((p) => p.quantity > 0),
      colours = [
        ...new Set(
          parts
            .map((p) => [p.colour, p.size].filter(Boolean).join(" / "))
            .filter(Boolean),
        ),
      ];
    const first = [line.name, colours.join(", ")].filter(Boolean).join(" · ");
    const detail = [
      parts.length > 1
        ? parts
            .map(
              (p) =>
                `${p.size || p.colour || "Allocated"} ${p.quantity} ${line.unit || "pcs"}`,
            )
            .join(" · ")
        : "",
      line.supplierCode
        ? `Supplier code ${line.supplierCode}`
        : "Supplier code not recorded",
    ]
      .filter(Boolean)
      .join(" · ");
    const height =
      Math.max(
        (wrap(first, 183, 9).length + wrap(detail, 183, 9).length) * 13,
        wrap(`${line.qty} ${line.unit || "pcs"}`, 40, 9).length * 13,
        wrap(money(line.amount), 93, 9).length * 13,
      ) + 14;
    if (y + height > bottom) {
      next();
      tableHead();
    }
    const firstHeight = text(first, left, y + 7, 183);
    text(detail, left, y + 7 + firstHeight, 183);
    [
      line.hsn || "—",
      `${line.qty} ${line.unit || "pcs"}`,
      money(number(line.rate)),
      `${number(line.disc)}%`,
      `${number(line.gst)}%`,
      money(line.amount),
    ].forEach((v, i) =>
      text(
        v,
        xs[i + 1],
        y + 7,
        widths[i + 1],
        9,
        13,
        ink,
        i > 0 ? "right" : "left",
      ),
    );
    y += height;
  }
  ensure(37);
  band(y, 25);
  label("TOTAL", left, y + 7, 183);
  const quantities = new Map<string, number>();
  doc.lines.forEach((l) =>
    quantities.set(
      String(l.unit || "pcs"),
      (quantities.get(String(l.unit || "pcs")) || 0) + number(l.qty),
    ),
  );
  const quantity = [...quantities].map(([u, q]) => `${q} ${u}`).join(", ");
  text(quantity, xs[2] - 35, y + 7, 75, 8, 11, muted, "right");
  text(
    money(t.lines.reduce((sum, l) => sum + l.amount, 0)),
    xs[6],
    y + 7,
    93,
    8,
    11,
    muted,
    "right",
  );
  y += 37;
  const transport = [
    `Transporter: ${show("transporter")}     LR no.: ${show("lr_no")}     LR date: ${show("lr_date")}     Vehicle: ${show("vehicle")}`,
    `E-way bill: ${show("eway")}     Packages: ${show("parcels")}     Weight: ${show("weight")}`,
  ];
  ensure(60);
  label("TRANSPORT · IF PROVIDED", left, y, width);
  y += 15;
  for (const value of transport) y += text(value, left, y, width);
  y += 12;
  // Keep the source's two-column financial block together where possible.
  const groups = invoiceTaxSummary(doc),
    leftHeight =
      46 +
      groups.length * 13 +
      wrap(amountInWords(t.net), 270, 9).length * 13 +
      100;
  const amountRows: Array<[string, number]> = [
    ["Gross value", t.gross],
    ["Line discounts", -t.disc],
    [
      "Freight / packing / other",
      number(h.freight) + number(h.packing) + number(h.other_ch),
    ],
    ["Overall discount", -t.overallDiscount],
    ["Taxable value", t.taxable],
    ...(inter
      ? [["IGST", t.igst] as [string, number]]
      : ([
          ["CGST", t.cgst],
          ["SGST", t.sgst],
        ] as Array<[string, number]>)),
    ["Round off", t.round],
  ];
  if (t.tcs) amountRows.push(["TCS", t.tcs]);
  if (t.tds) amountRows.push(["TDS", -t.tds]);
  ensure(Math.min(450, Math.max(leftHeight, amountRows.length * 13 + 100)));
  const lowerY = y,
    lowerPage = page;
  label("HSN-WISE TAX SUMMARY", left, y, 270);
  y += 16;
  // D01 uses five compact columns, not a spare column between SGST and tax.
  // Whole rupees match the approved summary; paise are retained when present.
  const summaryMoney = (value: number) =>
    `₹${(Math.abs(value) < 0.005 ? 0 : value).toLocaleString("en-IN", {
      minimumFractionDigits: Number.isInteger(Math.round(value * 100) / 100) ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  const summaryRows = groups.map((group) => [
    group.hsn,
    summaryMoney(group.taxable),
    summaryMoney(inter ? group.tax : group.tax / 2),
    ...(inter ? [] : [summaryMoney(group.tax / 2)]),
    summaryMoney(group.tax),
  ]);
  const summaryTotal = [
    "Total",
    summaryMoney(t.taxable),
    summaryMoney(inter ? t.igst : t.cgst),
    ...(inter ? [] : [summaryMoney(t.sgst)]),
    summaryMoney(t.cgst + t.sgst + t.igst),
  ];
  const headers = [
      "HSN",
      "TAXABLE",
      inter ? "IGST" : "CGST",
      ...(inter ? [] : ["SGST"]),
      "TOTAL TAX",
    ],
    minimumWidths = inter ? [24, 33, 28, 39] : [24, 33, 28, 30, 39],
    tw = headers.map((header, i) => Math.max(
      minimumWidths[i],
      normal.widthOfTextAtSize(header, 8),
      ...[...summaryRows, summaryTotal].map((row) =>
        normal.widthOfTextAtSize(row[i], 9),
      ),
    )),
    available = 270 - (headers.length - 1) * 6,
    required = tw.reduce((sum, column) => sum + column, 0);
  // Large values and charge descriptions may wrap, but columns never overlap
  // the adjacent financial totals. The ordinary fixture keeps D01's density.
  if (required > available) {
    const factor = available / required;
    tw.forEach((column, i) => { tw[i] = column * factor; });
  }
  const tx = tw.map((_, i) =>
    left + tw.slice(0, i).reduce((sum, column) => sum + column, 0) + i * 6,
  );
  headers.forEach((value, i) =>
    text(value, tx[i], y, tw[i], 8, 11, muted, i ? "right" : "left"),
  );
  y += Math.max(...headers.map((value, i) => wrap(value, tw[i], 8).length)) * 11 + 5;
  for (const values of [...summaryRows, summaryTotal]) {
    const height =
      Math.max(...values.map((value, i) => wrap(value, tw[i], 9).length)) * 13;
    ensure(height);
    values.forEach((value, i) =>
      text(value, tx[i], y, tw[i], 9, 13, ink, i ? "right" : "left"),
    );
    y += height;
  }
  y += 5;
  ensure(75);
  label("AMOUNT IN WORDS", left, y, 270);
  y += 16;
  y += text(amountInWords(t.net), left, y, 270) + 5;
  text("REMARKS", left, y, 270, 9, 13, muted);
  y += 13;
  y += text(show("remarks"), left, y, 270) + 13;
  ensure(39);
  text("ATTACHMENTS", left, y, 270, 9, 13, muted);
  y += 13;
  y += text(
    hasPurchaseSource(doc)
      ? "Original supplier invoice · saved separately"
      : "No supplier invoice attached",
    left,
    y,
    270,
    9,
    13,
    muted,
  );
  y += text(
    doc.lines.some((line) => line.photo || line.photoUploadId)
      ? "Added product photographs · separate files"
      : "No product photographs attached",
    left,
    y,
    270,
    9,
    13,
    muted,
  );
  const leftEnd = y;
  // A very long HSN table can paginate the left block. Place totals on that
  // final page instead of drawing on a previous page or clipping either side.
  let ay = page !== lowerPage || leftEnd > bottom - 110 ? y + 12 : lowerY;
  if (ay + amountRows.length * 13 + 100 > bottom) {
    next();
    ay = y;
  }
  for (const [key, value] of amountRows) {
    text(key, 328, ay, 139);
    text(money(value), 471, ay, 91, 9, 13, ink, "right");
    ay += 13;
  }
  ay += 4;
  const boxY = 842 - ay - 63;
  page.drawRectangle({ x: 334, y: boxY, width: 222, height: 63, color: soft });
  page.drawRectangle({
    x: 328,
    y: boxY + 6,
    width: 234,
    height: 51,
    color: soft,
  });
  for (const x of [334, 556])
    for (const by of [boxY + 6, boxY + 57])
      page.drawCircle({ x, y: by, size: 6, color: soft });
  label("NET AMOUNT · INCLUDING GST", 338, ay + 10, 214);
  text(money(t.net), 338, ay + 24, 214, 21, 29, ink, "right");
  ay += 67;
  text("Payment due", 328, ay, 95, 9, 13);
  text(date(show("due_date")), 427, ay, 135, 9, 13);
  ay += 13;
  y = Math.max(leftEnd, ay) + 12;
  const signoffs = [
    ["Prepared by", h.prepared_by],
    ["Received by", h.received_by_name],
    ["Approved by", h.approved_by_name],
  ].map(([key, value]) => `${key}: ${value || "—"}`),
    signoffHeight = Math.max(...signoffs.map((value) => wrap(value, 94, 9).length)) * 13;
  ensure(signoffHeight + 30);
  signoffs.forEach((value, i) =>
    text(value, left + i * 101, y, 94, 9, 13, muted),
  );
  y += signoffHeight + 8;
  const pageNumberTop = y;
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    if (i === pages.length - 1) {
      text(
        `Threadflo-generated purchase entry summary. The original supplier invoice is preserved separately. Page ${i + 1} of ${pages.length}.`,
        left,
        pageNumberTop,
        width,
        8,
        11,
        muted,
      );
      return;
    }
    p.drawText(`Page ${i + 1} of ${pages.length}`, {
      x: right - 55,
      y: 22,
      size: 7,
      font: normal,
      color: muted,
    });
  });
  return new Uint8Array(await pdf.save());
}
