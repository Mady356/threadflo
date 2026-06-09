"use client";

import { useParams } from "next/navigation";
import { useOSStore } from "@/lib/os-store";

export default function PrintCreditNotePage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const note = s.debitCreditNotes.find((n) => n.id === id && n.note_type === "credit") || s.debitCreditNotes.find((n) => n.note_type === "credit");
  const party = s.parties.find((p) => p.id === note?.party_id);
  return <section className="mx-auto max-w-3xl bg-white p-8 text-black print:p-0"><div className="flex items-start justify-between border-b border-black pb-3"><div><h2 className="text-2xl font-black">Credit Note</h2><p className="text-sm">{s.businessGroup.name}</p></div><p className="font-black">{note?.id || "Draft"}</p></div><div className="mt-5 grid gap-2 text-sm">{[["Party", party?.name || "Party"], ["Amount", `Rs ${note?.amount || 0}`], ["Reason", note?.reason || "Adjustment"], ["GST", JSON.stringify(note?.gst_fields || { needs_review: true })], ["Status", note?.status || "draft"], ["Linked record", note?.related_entity_type || "purchase/sale"]].map(([k,v]) => <div key={k} className="grid grid-cols-[140px_1fr] border-b border-black/20 py-2"><strong>{k}</strong><span>{v}</span></div>)}</div><div className="mt-10 grid grid-cols-2 gap-10 text-sm"><div className="border-t border-black pt-2">Prepared by</div><div className="border-t border-black pt-2">Approved by</div></div></section>;
}
