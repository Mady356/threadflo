"use client";

import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintJobIssuePage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const slip = s.jobIssueSlips.find((item) => item.id === id || item.job_id === id) || s.jobIssueSlips[0];
  const job = s.jobs.find((item) => item.id === slip?.job_id) || s.jobs.find((item) => item.id === id) || s.jobs[0];
  const party = s.parties.find((item) => item.id === slip?.issued_to_party_id || item.id === job?.assigned_party_id);
  const lines = slip?.lines?.length ? slip.lines : [{
    id: "fallback",
    product_id: job?.product_id || "",
    item_code: s.products.find((item) => item.id === job?.product_id)?.id || "",
    description: s.products.find((item) => item.id === job?.product_id)?.title || "Product",
    quantity: slip?.quantity || 1,
    unit: "pcs",
    rate: 0,
    from_location_id: s.products.find((item) => item.id === job?.product_id)?.current_location_id,
  }];

  return <section className="mx-auto max-w-4xl bg-white p-8 text-black print:p-0">
    <div className="flex items-start justify-between border-b-2 border-black pb-3"><div><h1 className="text-2xl font-black">JOB ISSUE SLIP</h1><p className="text-sm font-bold">{s.businessGroup.name}</p><p className="text-xs">Issued material list for external work</p></div><div className="text-right"><p className="text-xs uppercase">Slip No.</p><p className="font-black">{slip?.slip_number || `JIS-${id}`}</p><p className="mt-2 text-xs uppercase">Issue Date</p><p className="font-black">{slip?.issue_date || new Date().toISOString().slice(0, 10)}</p></div></div>
    <div className="mt-5 grid grid-cols-2 gap-3 text-sm"><Info label="Issued To" value={party?.name || "Worker"} /><Info label="Work Stage" value={job?.stage || "karigar"} /><Info label="Expected Return" value={slip?.expected_return_date || job?.due_date || "Not set"} /><Info label="Issued By" value={s.activeUser.name} /></div>
    <table className="mt-5 w-full border-collapse text-sm"><thead><tr className="bg-black text-left text-white">{["Item Code", "Description", "Qty", "UOM", "Rate", "From Location"].map((h) => <th key={h} className="border border-black px-2 py-2">{h}</th>)}</tr></thead><tbody>{lines.map((line) => <tr key={line.id}><td className="border border-black px-2 py-2 font-bold">{line.item_code}</td><td className="border border-black px-2 py-2">{line.description}</td><td className="border border-black px-2 py-2">{line.quantity}</td><td className="border border-black px-2 py-2">{line.unit}</td><td className="border border-black px-2 py-2">Rs {line.rate.toLocaleString("en-IN")}</td><td className="border border-black px-2 py-2">{s.locations.find((item) => item.id === line.from_location_id)?.name || "Source"}</td></tr>)}</tbody></table>
    <div className="mt-5 grid gap-3 text-sm"><Info label="Instructions" value={slip?.instructions || job?.instructions_text || "Work as instructed."} /><Info label="Design Intent Log" value={slip?.design_intent || "Attached/communicated separately"} /><Info label="Proof Attached" value={`${slip?.design_media_ids?.length || 0} design intent file(s)`} /></div>
    <div className="mt-12 grid grid-cols-3 gap-8 text-sm"><div className="border-t border-black pt-2">Issued by</div><div className="border-t border-black pt-2">Worker received</div><div className="border-t border-black pt-2">Checked on return</div></div>
  </section>;
}

function Info({ label, value }: { label: string; value: string }) {
  return <div className="border border-black/40 p-2"><p className="text-[10px] font-black uppercase">{label}</p><p className="mt-1 font-bold">{value}</p></div>;
}
