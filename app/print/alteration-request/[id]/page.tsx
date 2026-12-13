"use client";

import { businessDateOf, businessToday } from "@/lib/threadflo/business-calendar";
import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintAlterationRequestPage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const request = s.alterationRequests.find((a) => a.id === id) || s.alterationRequests[0];
  const product = s.products.find((p) => p.id === request?.product_id) || s.products[0];
  const rows = [
    ["Business", s.businessGroup.name],
    ["Date", businessDateOf(request?.created_at) || businessToday()],
    ["Product", product?.title || "Product"],
    ["Request", request?.request_type || "Alteration"],
    ["Instructions", request?.instructions || "Customer alteration instructions"],
    ["Charging", request?.charging_decision || "customer_pays"],
    ["Status", request?.status || "open"],
  ];
  return <section className="mx-auto max-w-3xl bg-white p-8 text-black print:p-0"><h2 className="border-b border-black pb-3 text-2xl font-black">Alteration Request</h2><div className="mt-5 grid gap-2 text-sm">{rows.map(([k,v]) => <div key={k} className="grid grid-cols-[160px_1fr] border-b border-black/20 py-2"><strong>{k}</strong><span>{v}</span></div>)}</div><div className="mt-10 border-t border-black pt-2 text-sm">Customer / staff signature</div></section>;
}
