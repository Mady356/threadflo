"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { captureJSON } from "@/lib/smart-capture/client";
import "./eway.css";

/** The 12 digits in fours, as the portal prints them. */
export const spaced = (number: string) => number.replace(/(\d{4})(?=\d)/g, "$1 ");

/** On an issued delivery invoice: what is due, or the number once it is in. */
export function EwayRow({ id, status }: { id: string; status: unknown }) {
  const due = status === "required" ? "Needed before the goods leave" : status === "not_required" ? "Not needed for this invoice" : "Check your state’s limit", [note, setNote] = useState("");
  useEffect(() => {
    let here = true;
    void captureJSON(`/api/sales/visits/${encodeURIComponent(id)}/eway`).then((value) => { const saved = value.evidence as { eway_number: string } | null; if (here) setNote(saved ? spaced(saved.eway_number) : due); }).catch(() => { if (here) setNote(due); });
    return () => { here = false; };
  }, [id, due]);
  return <Link className="ew-row" href={`/sales/eway-bill?visit=${id}`}><span><strong>E-way bill</strong><small>{note || "\u00a0"}</small></span><span aria-hidden="true">›</span></Link>;
}
