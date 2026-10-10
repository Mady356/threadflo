"use client";

import type { ShareAdapter } from "@/components/share/ShareSheet";
import type { SaleEntry, SaleLineItem } from "@/lib/os-types";
import { loadFont } from "@/lib/threadflo/purchase-share";
import { fileSafe } from "../native";

/**
 * Sales: the customer invoice built from the sale's stored values (prices,
 * discounts, tax and totals as issued — never re-priced from the catalogue),
 * or a record link. Excludes internal notes, accounting references and
 * salesperson details. Sharing never confirms, collects, refunds or returns.
 */

export type SaleInvoiceInput = {
  sale: SaleEntry;
  lines: SaleLineItem[];
  productTitle: (productId: string) => string;
  shop: { name: string; gstin: string | null };
};

const rupees = (n: number) => `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function saleInvoicePdf(input: SaleInvoiceInput) {
  const { sale, lines } = input;
  const [{ PDFDocument, rgb }, { default: fontkit }] = await Promise.all([import("pdf-lib"), import("@pdf-lib/fontkit")]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`Invoice ${sale.invoice_number || ""}`);
  const [sansBytes, serifBytes] = await Promise.all([loadFont("/fonts/threadflo/Inter-VariableFont.ttf"), loadFont("/fonts/threadflo/TiroDevanagariHindi-Regular.ttf")]);
  const sans = await pdf.embedFont(sansBytes, { subset: true }), serif = await pdf.embedFont(serifBytes, { subset: true });
  const W = 595, H = 842, M = 40;
  const ink = rgb(26 / 255, 26 / 255, 46 / 255), muted = rgb(69 / 255, 73 / 255, 94 / 255), rule = rgb(0.86, 0.85, 0.82);
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const draw = (t: string, x: number, size = 10, f = sans, color = ink) => page.drawText(t, { x, y: y - size, size, font: f, color });
  const right = (t: string, x: number, size = 10, f = sans) => draw(t, x - f.widthOfTextAtSize(t, size), size, f);
  page.drawRectangle({ x: M, y: H - M + 4, width: W - 2 * M, height: 4, color: rgb(139 / 255, 158 / 255, 196 / 255) });
  draw(input.shop.name, M, 15, serif);
  right("TAX INVOICE", W - M, 10);
  y -= 20;
  if (input.shop.gstin) draw(`GSTIN ${input.shop.gstin}`, M, 9, sans, muted);
  right(`Invoice ${sale.invoice_number || "—"}`, W - M, 11);
  y -= 15;
  right(`Date ${sale.sale_date}`, W - M, 9);
  y -= 22;
  draw(`Billed to: ${sale.customer_name || "Customer"}`, M, 10);
  y -= 24;
  const cols = [M, M + 250, M + 300, M + 380, W - M];
  const header = ["Item", "Qty", "Rate", "Discount", "Amount"];
  header.forEach((h, i) => (i === 0 ? draw(h, cols[0], 8.5, sans, muted) : right(h, cols[i] + (i < 4 ? 40 : 0), 8.5)));
  y -= 14;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rule });
  y -= 6;
  for (const l of lines) {
    if (y < 120) {
      page = pdf.addPage([W, H]);
      y = H - M;
    }
    const name = `${input.productTitle(l.product_id)}${l.item_code ? ` · ${l.item_code}` : ""}`;
    draw(name.length > 48 ? `${name.slice(0, 47)}…` : name, cols[0], 9.5);
    right(`${l.quantity} ${l.unit || ""}`.trim(), cols[1] + 40, 9.5);
    right(rupees(l.selling_price), cols[2] + 40, 9.5);
    right(l.discount ? rupees(l.discount) : "—", cols[3] + 40, 9.5);
    right(rupees(l.line_total), cols[4], 9.5);
    y -= 13;
    if (l.hsn_code || l.gst_rate) draw(`HSN ${l.hsn_code || "—"} · GST ${l.gst_rate ?? 0}%`, cols[0], 7.5, sans, muted);
    y -= 11;
  }
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rule });
  y -= 12;
  for (const [label, value, big] of [["Subtotal", sale.subtotal], ["Discount", -Math.abs(sale.discount_total || 0)], ["GST", sale.tax_total], ["Total", sale.total, true]] as const) {
    draw(label, W - M - 200, big ? 12 : 10, sans, big ? ink : muted);
    right(rupees(Number(value) || 0), W - M, big ? 12 : 10);
    y -= big ? 20 : 15;
  }
  if (sale.payment_amount) {
    draw(`Paid ${rupees(sale.payment_amount)}${sale.payment_mode ? ` · ${sale.payment_mode}` : ""}`, W - M - 200, 9, sans, muted);
    y -= 14;
  }
  const status = sale.status === "returned" ? "Returned" : sale.status === "cancelled" ? "Cancelled" : sale.status === "draft" ? "Draft — not issued" : null;
  if (status) {
    y -= 8;
    draw(status, M, 12, sans);
  }
  pdf.getPages().forEach((p) => p.drawText(`Issued values as recorded in Threadflo · ${sale.invoice_number || sale.id}`, { x: M, y: 22, size: 7, font: sans, color: muted }));
  const bytes = await pdf.save();
  return new File([new Uint8Array(bytes)], `Invoice-${fileSafe(sale.invoice_number || sale.id)}.pdf`, { type: "application/pdf" });
}

export function saleShareAdapter(input: SaleInvoiceInput): ShareAdapter {
  const { sale } = input;
  const issued = sale.status !== "draft";
  return {
    request: { sourceType: "sale", sourceId: sale.id },
    title: "Share sale",
    subtitle: [sale.customer_name || "Customer", [sale.invoice_number, sale.sale_date].filter(Boolean).join(" · ")],
    options: [
      { id: "invoice", intent: "document", kind: "file", label: "Customer invoice (PDF)", detail: "As issued, with the recorded prices", unavailable: issued ? undefined : "Confirm the sale first; drafts have no invoice.", defaultSelected: true },
      { id: "link", intent: "record_link", kind: "link", label: "Threadflo link", detail: "Opens this sale for people with access" },
    ],
    async prepare(sel) {
      if (sel.optionId === "link") return { title: `Sale ${sale.invoice_number || ""}`, files: [], url: `${window.location.origin}/r/${encodeURIComponent(sale.id)}`, text: `Sale ${sale.invoice_number || ""} · ${sale.customer_name || ""}`.trim(), format: "link" };
      return { title: `Invoice ${sale.invoice_number || ""}`, files: [await saleInvoicePdf(input)], format: "pdf" };
    },
  };
}
