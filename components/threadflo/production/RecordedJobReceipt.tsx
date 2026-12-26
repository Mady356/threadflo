"use client";

import { useState } from "react";
import type { AmendmentPiece } from "@/lib/production/amendments";
import "./production-issue.css";
import { ShareSheet } from "@/components/share/ShareSheet";
import { productionReceiptShareAdapter } from "@/lib/share/adapters/production";
import { materialRemaining, type Command, type Job } from "@/lib/production/workspace";
import { countText } from "@/lib/production/presentation";
import { Button, DirectoryRecord } from "../ui";
import { ProductionTask } from "./ProductionTask";
import { RecordLabel, RecordStatus, RecordSummary, RecordValue } from "./RecordParts";
import { PieceLabelsSheet, type LabelPiece } from "./PieceLabelsSheet";
import { rateSummary } from "./KarigarSheets";
import type { ProductionData } from "./useProduction";

type Receipt = { job: Job; receipt: { id: string; reference: string; date: string } };
type Allocation = { location: string; quantity: number };
type Material = { inputId: string; used: number; unused: number; lost?: number; lossReason?: string; allocations: Allocation[] };
type Output = { id: string; name: string; unit: string; quantity: number; stage: string; productId?: string; allocations: Allocation[] };
type Piece = { id: string; barcode: string };

export const jobReceiptUrl = (job: Pick<Job, "id" | "entity">, receipt: string) =>
  `/api/share/production/jobs/${job.id}/receipt?${new URLSearchParams({ entity: job.entity, receipt })}`;
const amount = (n: number, unit: string) => `${n} ${unit === "pcs" && n === 1 ? "pc" : unit}`;

/** The server's reply and the matching request identify this receipt and what it did to stock. */
export function RecordedJobReceipt({ records, commands, declinedPieces, data, onDone, onOpenJob }: {
  records: Receipt[];
  commands: Command[];
  declinedPieces?: AmendmentPiece[];
  data: ProductionData;
  onDone: () => void;
  onOpenJob?: (job: Job, rate?: boolean) => void;
}) {
  const [sharing, setSharing] = useState(false), [labels, setLabels] = useState(false);
  const first = records[0], multiple = records.length > 1;
  const karigar = (job: Job) => data.workers.find((worker) => worker.id === job.worker)?.name || "Karigar";
  const place = (location: string) => data.locations.find((row) => row.id === location)?.name || "Location unavailable";
  const groups = records.map(({ job, receipt }) => {
    const payload = commands.find((command) => command.id === job.id)?.payload;
    const outputs: Output[] = payload?.outputs || [];
    const materials = ((payload?.materials || []) as Material[]).flatMap((row) => {
      const input = job.inputs.find((item) => item.id === row.inputId);
      if (!input) return [];
      const piece = row.unused === 1 && input.quantity === 1
        ? declinedPieces?.find((piece) => piece.stockId === input.stockId && piece.itemId === input.orderItemId) : undefined;
      return [{ ...row, input, piece }];
    });
    const pieces = ((payload?.identityReview?.outputs || []) as { outputId: string; pieces: Piece[] }[]).flatMap((row) => {
      const output = outputs.find((line) => line.id === row.outputId);
      const product = data.products.find((line) => line.id === output?.productId);
      const code = job.outputs.find((line) => line.id === row.outputId)?.code || String(product?.business_product_code || "");
      return row.pieces.map((piece): LabelPiece => ({ ...piece, name: output?.name || "Item", code, product: output?.productId || "" }));
    });
    return { job, receipt, outputs, materials, pieces,
      remaining: job.inputs.map((input) => ({ quantity: materialRemaining(input), unit: input.unit })).filter((row) => row.quantity > 0) };
  });
  const outputs = groups.flatMap((group) => group.outputs), pieces = groups.flatMap((group) => group.pieces);
  const materials = groups.flatMap((group) => group.materials);
  const materialOnly = !outputs.length, partial = groups.some((group) => group.job.status !== "completed");
  const lost = materials.filter((row) => Number(row.lost) > 0);
  const spoiled = lost.every((row) => /spoiled/i.test(row.lossReason || ""));
  const back = materials.filter((row) => row.unused > 0);
  const remaining = groups.flatMap((group) => group.remaining);
  const split = outputs.some((row) => row.allocations.filter((line) => line.quantity > 0).length > 1);
  const status = [
    partial ? remaining.length ? `${countText(remaining)} still with karigar` : "Job still open"
      : materialOnly ? "Nothing finished · job complete" : multiple ? records.length === 2 ? "Both jobs complete" : `${records.length} jobs complete` : "Job complete",
    lost.length ? `${countText(lost.map((row) => ({ quantity: row.lost!, unit: row.input.unit })))} ${spoiled ? "spoiled" : "lost"}` : "",
  ].filter(Boolean).join(" · ");
  const node = multiple ? "2940:24340" : lost.length ? "3128:41056" : materialOnly ? partial ? "2941:25808" : "2940:24289"
    : split ? "2941:26816" : partial ? "2940:24225" : "2940:24161";
  const date = new Date(first.receipt.date + "T12:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const orders = [...new Map(records.flatMap(({ job }) => (job.orderGroups || []).map((group) => [group.orderId, group] as const))).values()];
  const sales = [...new Map(orders.flatMap(({ snapshot }) => snapshot.sourceAllocations?.length
    ? snapshot.sourceAllocations.map((row) => [row.orderId, row.reference] as const)
    : snapshot.sourceOrderId ? [[snapshot.sourceOrderId, snapshot.sourceReference || "Sales Order"] as const] : [])).entries()];
  const entity = first.job.entity;
  return (
    <ProductionTask title="Job receipt" onBack={onDone} node={node} className="production-record-page production-job-receipt"
      footer={<>
        <Button variant="primary" onClick={() => setSharing(true)}>Share receipt</Button>
        <Button onClick={onDone}>Done</Button>
      </>}>
      <RecordSummary total
        name={[...new Set(records.map(({ job }) => karigar(job)))].join(", ")}
        detail={[multiple ? records.map((row) => row.receipt.reference).join(", ") : first.receipt.reference, multiple ? `${records.length} jobs` : first.job.reference, date].join(" · ")}
        left={materialOnly ? back.length ? `${countText(back.map((row) => ({ quantity: row.unused, unit: row.input.unit })))} came back` : "Nothing finished" : `${countText(outputs)} received`}
        {...(multiple ? { onOpen: () => setSharing(true) } : { href: jobReceiptUrl(first.job, first.receipt.id) })} />
      <RecordStatus>{status}</RecordStatus>
      <RecordLabel>Items</RecordLabel>
      {groups.flatMap(({ job, outputs, materials }) => {
        const prefix = multiple ? `${job.reference} · ` : "";
        return [
          ...outputs.flatMap((out) => out.allocations.filter((row) => row.quantity > 0).map((row, index) => (
            <RecordValue key={`${out.id}:${index}`} label={`${prefix}${out.name}${out.stage === "wip" ? " · needs more work" : ""}`}
              value={multiple ? amount(row.quantity, out.unit) : `${amount(row.quantity, out.unit)} · ${place(row.location)}`} />
          ))),
          ...materials.filter((row) => row.unused > 0).flatMap((row) =>
            (row.allocations.length ? row.allocations : [{ location: job.source, quantity: row.unused }]).filter((line) => line.quantity > 0).map((line, index) => (
              <RecordValue key={`${row.inputId}:back:${index}`} label={prefix + (row.piece?.barcode || `${row.input.name} came back`)}
                value={`${amount(line.quantity, row.input.unit)} · ${place(line.location)}`} />
            ))),
          ...materials.filter((row) => Number(row.lost) > 0).map((row) => {
            const by = job.writeOffs?.filter((entry) => entry.inputId === row.inputId).at(-1)?.byName;
            return <RecordValue key={`${row.inputId}:lost`} label={prefix + (row.lossReason || "Lost or spoiled")}
              value={`${amount(row.lost!, row.input.unit)} ${row.input.name}${by ? ` · by ${by}` : ""}`} />;
          }),
        ];
      })}
      {materials.some((row) => row.used > 0) ? (
        <details className="production-material-details">
          <summary><span className="tf-directory-identity"><strong>Material used</strong><small>{countText(materials.map((row) => ({ quantity: row.used, unit: row.input.unit })))}</small></span></summary>
          {materials.filter((row) => row.used > 0).map((row) => <RecordValue key={row.inputId} label={row.input.name} value={amount(row.used, row.input.unit)} />)}
        </details>
      ) : null}
      {pieces.length || (!multiple && !materialOnly && onOpenJob) || (materialOnly && partial) ? <RecordLabel>Actions</RecordLabel> : null}
      {pieces.length ? <DirectoryRecord name="Print labels" detail={`${pieces.length} new ${pieces.length === 1 ? "piece" : "pieces"}`} onClick={() => setLabels(true)} /> : null}
      {!multiple && !materialOnly && onOpenJob ? <DirectoryRecord name="Karigar’s rate" detail={rateSummary(first.job)}
        onClick={() => onOpenJob(first.job, first.job.rate.status !== "agreed" || Boolean(first.job.quote))} /> : null}
      {materialOnly && partial ? <DirectoryRecord name="Give out again" detail={`Start a new job with ${back.length === 1 ? "this piece" : "these pieces"}`}
        href={`/production/job-issue?${new URLSearchParams({ entity })}`} /> : null}
      <RecordLabel>Documents</RecordLabel>
      {records.map(({ job }) => onOpenJob
        ? <DirectoryRecord key={job.id} name="Job" detail={job.reference} onClick={() => onOpenJob(job)} />
        : <DirectoryRecord key={job.id} name="Job" detail={job.reference} href={`/production?${new URLSearchParams({ job: job.id, entity: job.entity })}`} />)}
      {orders.map((group) => <DirectoryRecord key={group.orderId} name="Production Order" detail={[group.snapshot.reference, group.snapshot.name].filter(Boolean).join(" · ")}
        href={`/production?${new URLSearchParams({ section: "orders", order: group.orderId, entity })}`} />)}
      {sales.map(([id, reference]) => <DirectoryRecord key={id} name="Sales Order" detail={reference}
        href={`/sales/orders?${new URLSearchParams({ id, entity })}`} />)}
      {labels ? <PieceLabelsSheet job={first.job.id} title={multiple ? `${records.length} jobs` : first.receipt.reference} pieces={pieces} onClose={() => setLabels(false)} /> : null}
      {sharing ? <ShareSheet adapter={productionReceiptShareAdapter(records)} onClose={() => setSharing(false)} /> : null}
    </ProductionTask>
  );
}
