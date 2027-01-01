"use client";
import { useState } from "react";
import type { ItemReturnsView } from "@/lib/app-checks/item-returns";
import { useCheck } from "@/lib/app-checks/use-check";
import { useAgentLines } from "@/lib/connection-agents/use-lines";
import { CheckNotice, CheckPage, CheckSection, CheckValue } from "./CheckViews";
import "./item-returns.css";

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
        <dl>{data.rows.map((row) => <div className="tf-check-value tf-check-reason" key={row.reason + row.detail}>
          <dt>{row.reason}{row.detail ? <small>{row.detail}</small> : null}</dt><dd>{row.value}</dd>
        </div>)}{online.map((line, index) => line.kind === "row" ? <div className="tf-check-value tf-check-reason" key={"online" + index}>
          <dt>{line.title}{line.detail ? <small>{line.detail}</small> : null}</dt><dd>{line.value}</dd>
        </div> : null)}</dl>
      </CheckSection>
      {data.more ? <p>{data.more}</p> : null}
      {data.suggestion ? <CheckNotice tone="info" title={data.suggestion.title}>{data.suggestion.message}</CheckNotice> : null}
      <p>Pieces sold in the last 6 months. Exchanges are counted as came back.</p>
    </CheckPage> : null}
  </>;
}
