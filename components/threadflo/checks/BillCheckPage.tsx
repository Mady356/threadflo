"use client";
import type { BillCheckView } from "@/lib/app-checks/bill";
import { Button } from "../ui";
import { CheckPage, CheckSection, CheckValue } from "./CheckViews";

export function BillCheckPage({ bill, supplier, invoice, onPhoto, onClose }: {
  bill: BillCheckView; supplier: string; invoice: string; onPhoto?: () => void; onClose: () => void;
}) {
  return <CheckPage title="Check this bill" context={[invoice, supplier].filter(Boolean).join(" · ") || undefined} onClose={onClose}
    footer={<>
      {onPhoto ? <Button variant="primary" onClick={() => { onClose(); onPhoto(); }}>View invoice photo</Button> : null}
      <Button variant={onPhoto ? "secondary" : "primary"} onClick={onClose}>Back to purchase</Button>
    </>}>
    {bill.sections.map((section) => <CheckSection heading={section.heading} key={section.heading}>
      <dl>{section.rows.map((row) => <CheckValue key={row.label + row.value} {...row} />)}</dl>
    </CheckSection>)}
    <p>If the photo was read wrong, correct the item. If the bill is wrong, ask {supplier || "the supplier"} for a new one.</p>
  </CheckPage>;
}
