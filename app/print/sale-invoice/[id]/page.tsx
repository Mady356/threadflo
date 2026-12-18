"use client";

import { businessToday } from "@/lib/threadflo/business-calendar";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useOSStore } from "@/lib/os-store";

export default function PrintSaleInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const sale = s.saleEntries.find((item) => item.id === id);
  if (!sale) return <section role="status">{s.operationalHydrated ? 'Sale not found. No other invoice has been substituted.' : 'Loading invoice…'}</section>;
  if (sale.sales_visit_id) return <Link href={`/print/sales-visit/${sale.sales_visit_id}`}>Open the saved sale invoice</Link>;
  const lines = s.saleLines.filter((line) => line.sale_entry_id === sale?.id);
  const customer = s.parties.find((party) => party.id === sale?.customer_id);
  const entity = s.companyEntities.find((item) => item.id === sale?.company_entity_id);
  const accounting = s.accounting.find((item) => item.id === sale?.accounting_id || item.related_entity_id === sale?.id);
  return <section className="mx-auto max-w-4xl bg-white p-8 text-black print:p-0">
    <div className="flex items-start justify-between border-b-2 border-black pb-3"><div><h1 className="text-2xl font-black">SALE INVOICE</h1><p className="text-sm font-bold">{entity?.legal_name || s.businessGroup.name}</p><p className="text-xs">GSTIN: {entity?.gstin || "Needs review"}</p></div><div className="text-right"><p className="text-xs uppercase">Invoice No.</p><p className="font-black">{sale?.invoice_number || "Draft"}</p><p className="mt-2 text-xs uppercase">Date</p><p className="font-black">{sale?.sale_date || businessToday()}</p></div></div>
    <div className="mt-4 grid gap-2 text-sm md:grid-cols-2">{[["Customer", sale?.customer_name || customer?.name || "Customer"], ["Phone", sale?.customer_phone || customer?.phone || ""], ["Occasion", sale?.occasion || ""], ["Channel", sale?.sale_channel || "retail"], ["E-invoice", sale?.e_invoice_required ? "Required" : "Not marked"], ["E-way bill", sale?.e_way_bill_required ? "Required" : "Not required"], ["Payment", `${sale?.payment_mode || "not paid"} · Rs ${(sale?.payment_amount || 0).toLocaleString("en-IN")}`], ["Accounting row", accounting?.id || "Pending"]].map(([k, v]) => <div key={k} className="grid grid-cols-[130px_1fr] border-b border-black/20 py-2"><strong>{k}</strong><span>{v}</span></div>)}</div>
    <table className="mt-5 w-full border-collapse text-sm"><thead><tr className="bg-black text-left text-white">{["Item Code", "Description", "Qty", "Rate", "Discount", "HSN", "GST %", "Line Total"].map((h) => <th key={h} className="border border-black px-2 py-2">{h}</th>)}</tr></thead><tbody>{lines.map((line) => { const product = s.products.find((item) => item.id === line.product_id); return <tr key={line.id}><td className="border border-black px-2 py-2 font-bold">{line.item_code || line.product_id}</td><td className="border border-black px-2 py-2">{product?.title || "Product"}</td><td className="border border-black px-2 py-2">{line.quantity} {line.unit || "pcs"}</td><td className="border border-black px-2 py-2">Rs {line.selling_price.toLocaleString("en-IN")}</td><td className="border border-black px-2 py-2">Rs {line.discount.toLocaleString("en-IN")}</td><td className="border border-black px-2 py-2">{line.hsn_code || ""}</td><td className="border border-black px-2 py-2">{line.gst_rate || 0}</td><td className="border border-black px-2 py-2 font-bold">Rs {line.line_total.toLocaleString("en-IN")}</td></tr>; })}</tbody></table>
    <div className="ml-auto mt-5 w-full max-w-sm text-sm"><div className="flex justify-between border-b border-black/30 py-1"><span>Subtotal</span><strong>Rs {(sale?.subtotal || 0).toLocaleString("en-IN")}</strong></div><div className="flex justify-between border-b border-black/30 py-1"><span>Discount</span><strong>Rs {(sale?.discount_total || 0).toLocaleString("en-IN")}</strong></div><div className="flex justify-between border-b border-black/30 py-1"><span>GST</span><strong>Rs {(sale?.tax_total || 0).toLocaleString("en-IN")}</strong></div><div className="flex justify-between border-b-2 border-black py-2 text-lg"><strong>Total</strong><strong>Rs {(sale?.total || 0).toLocaleString("en-IN")}</strong></div></div>
    <div className="mt-5 rounded-md border border-black p-3 text-xs"><strong>Sale notes:</strong> {sale?.notes || "No notes attached"}</div>
    <div className="mt-12 grid grid-cols-3 gap-8 text-sm"><div className="border-t border-black pt-2">Prepared by</div><div className="border-t border-black pt-2">Customer</div><div className="border-t border-black pt-2">Accounts</div></div>
  </section>;
}
