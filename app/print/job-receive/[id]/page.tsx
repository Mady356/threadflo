"use client";

import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintJobReceivePage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const record = s.jobReceiveRecords.find((r) => r.id === id) || s.jobReceiveRecords[0];
  const job = s.jobs.find((j) => j.id === record?.job_id) || s.jobs[0];
  const product = s.products.find((p) => p.id === job?.product_id);
  const rows = [
    ["Business", s.businessGroup.name],
    ["Date", record?.received_date || new Date().toISOString().slice(0, 10)],
    ["Product", product?.title || "Product"],
    ["Quantity received", String(record?.quantity_received || 0)],
    ["Quantity rejected", String(record?.quantity_rejected || 0)],
    ["Quality", record?.quality_status || "Needs review"],
    ["Quoted rate", `Rs ${record?.karigar_quoted_rate || job?.quoted_rate || 0}`],
    ["Agreed rate", `Rs ${record?.owner_agreed_rate || job?.agreed_rate || 0}`],
    ["Difference", `Rs ${record?.rate_difference || 0}`],
    ["Notes", record?.notes || "Human receive check"],
  ];
  return <section className="mx-auto max-w-3xl bg-white p-8 text-black print:p-0"><h2 className="border-b border-black pb-3 text-2xl font-black">Job Receive Slip</h2><div className="mt-5 grid gap-2 text-sm">{rows.map(([k,v]) => <div key={k} className="grid grid-cols-[170px_1fr] border-b border-black/20 py-2"><strong>{k}</strong><span>{v}</span></div>)}</div><div className="mt-10 border-t border-black pt-2 text-sm">Received by signature</div></section>;
}
