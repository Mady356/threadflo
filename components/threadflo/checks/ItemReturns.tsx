"use client";
import { useState } from "react";
import type { ItemReturnsView } from "@/lib/app-checks/item-returns";
import { useCheck } from "@/lib/app-checks/use-check";
import { useAgentLines } from "@/lib/connection-agents/use-lines";
import { CheckNotice, CheckPage, CheckSection, CheckValue } from "./CheckViews";
import "../more.css";
import "./item-returns.css";

/** A reason, in the two-line row of the item's own page. It opens nothing, so it has no arrow. */
export function ReasonRow({ title, detail, value }: { title: string; detail?: string; value?: string }) {
  return <div className="more-menu-row"><span><strong>{title}</strong>{detail ? <small>{detail}</small> : null}</span>{value ? <span>{value}</span> : null}</div>;
}

/** One row under Pricing & tax. Nothing at all when nothing came back. */
export function ItemReturns({ entity, product, name, code }: { entity: string; product: string; name: string; code: string }) {
  const { data } = useCheck<ItemReturnsView>("item-returns", entity, { product });
  const [open, setOpen] = useState(false);
  // Reasons given online, when the owner switched that on. Asked only once this page is open.
  const online = useAgentLines("item_returns", { entity, product }, open);
  if (!data) return null;
  return <>
    <button type="button" className="more-menu-row" onClick={() => setOpen(true)}>
      <span><strong>Returns</strong><small>{data.detail}</small></span>
      <span aria-hidden="true">›</span>
    </button>
    {open ? <CheckPage title="Returns" context={[name, code].filter(Boolean).join(" · ")} onClose={() => setOpen(false)}>
      <CheckSection><dl>
        <CheckValue label="Sold" value={data.sold} />
        <CheckValue label="Came back" value={data.cameBack} />
      </dl></CheckSection>
      <CheckSection heading="What customers said">
        {data.rows.map((row) => <ReasonRow key={row.reason + row.detail} title={row.reason} detail={row.detail} value={row.value} />)}
        {online.map((line, index) => line.kind === "row" ? <ReasonRow key={"online" + index} title={line.title} detail={line.detail} value={line.value} /> : null)}
      </CheckSection>
      {data.more ? <p>{data.more}</p> : null}
      {data.suggestion ? <CheckNotice tone="info" title={data.suggestion.title}>{data.suggestion.message}</CheckNotice> : null}
      <p>Pieces sold in the last 6 months. Exchanges are counted as came back.</p>
    </CheckPage> : null}
  </>;
}
