"use client";

import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintJobIssuePage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const job = s.jobs.find((j) => j.id === id) || s.jobs[0];
  const product = s.products.find((p) => p.id === job?.product_id);
  const party = s.parties.find((p) => p.id === job?.assigned_party_id);
  const rows = [
    ["Business", s.businessGroup.name],
    ["Date", new Date().toISOString().slice(0, 10)],
    ["Issued to", party?.name || "Party"],
    ["Product", product?.title || "Product"],
    ["Stage", job?.stage || "work"],
    ["Quantity", "1"],
    ["Instructions", job?.instructions_text || "Work as instructed."],
    ["Expected return", job?.due_date || "Not set"],
    ["Issued by", s.activeUser.name],
    ["Barcode/QR", product?.barcode || product?.palki_sku || "Pending"],
  ];
  return <PrintSheet title="Job Issue Slip" number={`JIS-${job?.id || id}`} rows={rows} />;
}

function PrintSheet({ title, number, rows }: { title: string; number: string; rows: string[][] }) {
  return <section className="mx-auto max-w-3xl bg-white p-8 text-black shadow-none print:p-0"><div className="flex items-start justify-between border-b border-black pb-3"><div><h2 className="text-2xl font-black">{title}</h2><p className="text-sm">Satvaseekr structured paper workflow</p></div><p className="font-black">{number}</p></div><div className="mt-5 grid gap-2">{rows.map(([k,v]) => <div key={k} className="grid grid-cols-[160px_1fr] border-b border-black/20 py-2 text-sm"><strong>{k}</strong><span>{v}</span></div>)}</div><div className="mt-10 grid grid-cols-2 gap-10 text-sm"><div className="border-t border-black pt-2">Issued by signature</div><div className="border-t border-black pt-2">Received by signature</div></div></section>;
}
