"use client";
import { useState } from "react";
import type { WorkerPiecesView } from "@/lib/app-checks/worker-pieces";
import { useCheck } from "@/lib/app-checks/use-check";
import { CheckPage, CheckRow, CheckSection, CheckValue } from "./CheckViews";

/** One row under Work history. Nothing at all when there is nothing to say. */
export function WorkerPieces({ entity, worker, name, back }: { entity: string; worker: string; name: string; back: string }) {
  const { data } = useCheck<WorkerPiecesView>("worker-pieces", entity, { worker });
  const [open, setOpen] = useState(false);
  if (!data) return null;
  return <>
    <button type="button" className="more-menu-row" onClick={() => setOpen(true)}>
      <span><strong>Checked pieces</strong><small>{data.detail}</small></span>
      <span aria-hidden="true">›</span>
    </button>
    {open ? <CheckPage title="Checked pieces" context={`${name} · last 6 months`} onClose={() => setOpen(false)}>
      <CheckSection><dl>
        <CheckValue label="Jobs" value={data.jobs} />
        <CheckValue label="Pieces checked" value={data.pieces} />
        <CheckValue label="Sent back for rework" value={data.rework} />
      </dl></CheckSection>
      <CheckSection heading="Jobs with rework">
        {data.rows.map((row) => <CheckRow key={row.id} title={row.title} detail={row.detail} value={row.value}
          href={`/production?job=${row.id}&return=${encodeURIComponent(back)}`} />)}
      </CheckSection>
      {data.more ? <p>{data.more}</p> : null}
      <p>Rework can come from the fabric, the design or the instructions. Open a job to see its notes.</p>
    </CheckPage> : null}
  </>;
}
