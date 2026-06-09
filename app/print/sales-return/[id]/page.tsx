"use client";

import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintSalesReturnPage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const ret = s.salesReturns.find((item) => item.id === id) || s.salesReturns[0];
  const sale = s.saleEntries.find((item) => item.id === ret?.sale_id);
  const product = s.products.find((item) => item.id === ret?.product_id);
  const customer = s.parties.find((item) => item.id === sale?.customer_id || item.id === ret?.customer_id);
  const accounting = s.accounting.find((item) => item.id === ret?.accounting_id || item.related_entity_id === ret?.id);
  const proof = s.media.find((item) => item.id === ret?.source_media_id);
  return <section className="mx-auto max-w-4xl bg-white p-8 text-black print:p-0">
    <div className="flex items-start justify-between border-b-2 border-black pb-3"><div><h1 className="text-2xl font-black">SALES RETURN</h1><p className="text-sm font-bold">{s.businessGroup.name}</p><p className="text-xs">Customer-side return accounting entry</p></div><div className="text-right"><p className="text-xs uppercase">Return No.</p><p className="font-black">{ret?.id || "Draft"}</p><p className="mt-2 text-xs uppercase">Original Sale</p><p className="font-black">{sale?.invoice_number || ret?.sale_id || "Needs review"}</p></div></div>
    <div className="mt-5 grid gap-3 text-sm md:grid-cols-2">{[["Customer", customer?.name || sale?.customer_name || "Customer"], ["Product", product?.title || ret?.product_id || "Product"], ["Item code", product?.id || ""], ["Reason", ret?.reason || "Return"], ["Condition", ret?.condition || "Needs review"], ["Refund amount", `Rs ${(ret?.refund_amount || 0).toLocaleString("en-IN")}`], ["Accounting row", accounting?.id || "Pending"], ["Proof", proof?.notes || "No proof attached"]].map(([k, v]) => <div key={k} className="grid grid-cols-[140px_1fr] border-b border-black/20 py-2"><strong>{k}</strong><span>{v}</span></div>)}</div>
    <div className="mt-12 grid grid-cols-3 gap-8 text-sm"><div className="border-t border-black pt-2">Received by</div><div className="border-t border-black pt-2">Customer</div><div className="border-t border-black pt-2">Accounts</div></div>
  </section>;
}
