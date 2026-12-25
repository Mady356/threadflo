"use client";
import { useState } from "react";
import type { SupplierDeliveriesView } from "@/lib/app-checks/supplier-deliveries";
import { useCheck } from "@/lib/app-checks/use-check";
import { CheckPage, CheckRow, CheckSection, CheckValue } from "./CheckViews";

/** One row on Supplier details, and the page it opens. Nothing at all when there is nothing to say. */
export function SupplierDeliveries({ entity, party }: { entity: string; party: string }) {
  const { data } = useCheck<SupplierDeliveriesView>("supplier-deliveries", entity, { party });
  const [open, setOpen] = useState(false);
  if (!data) return null;
  return <>
    <CheckRow title={data.title} detail={data.detail} onOpen={() => setOpen(true)} />
    {open ? <CheckPage title={data.title} context={data.context} onClose={() => setOpen(false)}>
      {data.sections.map((section) => <CheckSection heading={section.heading} key={section.heading}>
        <dl>{section.rows.map((row) => <CheckValue key={row.label} {...row} />)}</dl>
      </CheckSection>)}
      <p>{data.note}</p>
    </CheckPage> : null}
  </>;
}
