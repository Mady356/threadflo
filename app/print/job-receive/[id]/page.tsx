"use client";

import { businessToday } from "@/lib/threadflo/business-calendar";
import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintJobReceivePage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const record = s.jobReceiveRecords.find((item) => item.id === id) || s.jobReceiveRecords[0];
  const slip = s.jobIssueSlips.find((item) => item.id === record?.issue_slip_id || item.job_id === record?.job_id);
  const job = s.jobs.find((item) => item.id === record?.job_id) || s.jobs[0];
  const party = s.parties.find((item) => item.id === job?.assigned_party_id);
  const output = s.products.find((item) => item.id === record?.output_product_id);
  const accounting = s.accounting.find((item) => item.id === record?.accounting_id || item.related_entity_id === record?.id);

  return <section className="mx-auto max-w-4xl bg-white p-8 text-black print:p-0">
    <div className="flex items-start justify-between border-b-2 border-black pb-3"><div><h1 className="text-2xl font-black">JOB RECEIVE RECORD</h1><p className="text-sm font-bold">{s.businessGroup.name}</p><p className="text-xs">Accounting entry for returned work and WIP output</p></div><div className="text-right"><p className="text-xs uppercase">Receive No.</p><p className="font-black">{record?.id || "Draft"}</p><p className="mt-2 text-xs uppercase">Issue Slip</p><p className="font-black">{slip?.slip_number || record?.issue_slip_id || "Needs slip"}</p></div></div>
    <div className="mt-5 grid grid-cols-2 gap-3 text-sm"><Info label="Worker" value={party?.name || "External party"} /><Info label="Received Date" value={record?.received_date || businessToday()} /><Info label="Received At" value={s.locations.find((item) => item.id === record?.received_location_id)?.name || "Godown"} /><Info label="Quality" value={record?.quality_status || "Needs review"} /></div>
    <table className="mt-5 w-full border-collapse text-sm"><thead><tr className="bg-black text-left text-white">{["Issued Item Code", "Input Material", "Issued Qty", "Output Code", "Output / WIP", "Qty Received"].map((h) => <th key={h} className="border border-black px-2 py-2">{h}</th>)}</tr></thead><tbody>{(slip?.lines || []).map((line) => <tr key={line.id}><td className="border border-black px-2 py-2 font-bold">{line.item_code}</td><td className="border border-black px-2 py-2">{line.description}</td><td className="border border-black px-2 py-2">{line.quantity} {line.unit}</td><td className="border border-black px-2 py-2 font-bold">{record?.output_internal_code || output?.id || "Pending"}</td><td className="border border-black px-2 py-2">{record?.output_title || output?.title || "WIP output"}</td><td className="border border-black px-2 py-2">{record?.quantity_received || 0}</td></tr>)}{!slip?.lines?.length && <tr><td className="border border-black px-2 py-2" colSpan={6}>Issue lines not available.</td></tr>}</tbody></table>
    <div className="mt-5 grid grid-cols-4 gap-3 text-sm"><Info label="Quoted Rate" value={`Rs ${(record?.karigar_quoted_rate || 0).toLocaleString("en-IN")}`} /><Info label="Agreed Rate" value={`Rs ${(record?.owner_agreed_rate || 0).toLocaleString("en-IN")}`} /><Info label="Rate Difference" value={`Rs ${(record?.rate_difference || 0).toLocaleString("en-IN")}`} /><Info label="Accounting Row" value={accounting?.id || "Pending"} /></div>
    <div className="mt-5 grid gap-3 text-sm"><Info label="Rate Cut Record" value={record?.rate_cut_reason || "No rate cut"} /><Info label="Proof Attached" value={`Slip: ${record?.returned_slip_media_id || "not attached"} · Goods: ${record?.returned_product_media_id || "not attached"}`} /><Info label="Notes" value={record?.notes || "Input material consumed into WIP output."} /></div>
    <div className="mt-12 grid grid-cols-3 gap-8 text-sm"><div className="border-t border-black pt-2">Received by</div><div className="border-t border-black pt-2">Owner approved rate</div><div className="border-t border-black pt-2">Accounts posted</div></div>
  </section>;
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="border border-black/40 p-2"><p className="text-[10px] font-black uppercase">{label}</p><p className="mt-1 font-bold">{value}</p></div>;
}
