"use client";
import { useRouter } from "next/navigation";
import { useOSAccess } from "@/components/os/useOSAccess";
import { gstSetupOn } from "@/lib/tax/item-gst-switch";

/** On a sale that waits for GST: the way to settle it, for the people who may. The sale is kept before the page changes. */
export function SaleGstHelp({ sale, items = false, turnover = false, keep }: { sale: string; items?: boolean; turnover?: boolean; keep: () => Promise<unknown> }) {
  const router = useRouter(), { role } = useOSAccess();
  if (!gstSetupOn()) return null;
  const link = (label: string, to: string) => <button type="button" className="sv-text-link" onClick={() => void keep().then((kept) => { if (kept) router.push(to); })}>{label}</button>;
  return <>
    {items && ["owner", "admin", "manager"].includes(role) ? link("Confirm GST on items", `/more/products/gst?sale=${sale}`) : null}
    {turnover && ["owner", "admin"].includes(role) ? link("Answer the turnover question", "/more/settings/business?from=gst") : null}
  </>;
}
