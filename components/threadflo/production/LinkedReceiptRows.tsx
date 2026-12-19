import type { ReactNode } from "react";
import type { Command, Job } from "@/lib/production/workspace";
import { RecordIdentity } from "../ui";

type Piece = { id: string; barcode: string; location: string };
type ReviewedOutput = { outputId: string; pieces: Piece[] };
type Output = {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  stage: string;
  orderGroupId: string;
  orderGroupIds?: string[];
  orderItemId: string;
};

export function linkedReceiptOutputs(job: Job, command?: Command) {
  const outputs: Output[] = command?.payload.outputs || [];
  const reviewed: ReviewedOutput[] =
    command?.payload.identityReview?.outputs || [];
  const linked = outputs.flatMap((output) => {
    if (
      output.stage !== "finished" ||
      (output.orderGroupIds &&
        (output.orderGroupIds.length !== 1 ||
          output.orderGroupIds[0] !== output.orderGroupId))
    )
      return [];
    const plan = job.orderGroups?.find(
      (group) => group.id === output.orderGroupId,
    )?.snapshot;
    const pieces = reviewed.find((row) => row.outputId === output.id)?.pieces;
    if (!plan || !pieces?.length || pieces.length !== output.quantity)
      return [];
    const allocations = plan.sourceAllocations || [];
    const sources = allocations.length
      ? allocations
          .filter((row) => row.itemId === output.orderItemId)
          .map((row) => ({ id: row.orderId, reference: row.reference }))
      : plan.sourceOrderId
        ? [
            {
              id: plan.sourceOrderId,
              reference: plan.sourceReference || "Sales Order",
            },
          ]
        : [];
    return sources.length ? [{ output, plan, pieces, sources }] : [];
  });
  // Mixed and unresolved allocations need the full per-output review.
  return linked.length === outputs.length ? linked : [];
}

export function ReceiptDetails({
  collapsed,
  summary,
  children,
}: {
  collapsed: boolean;
  summary: string;
  children: ReactNode;
}) {
  return collapsed ? (
    <details className="production-linked-details">
      <summary>{summary}</summary>
      {children}
    </details>
  ) : (
    <>{children}</>
  );
}

export function LinkedReceiptRows({
  rows,
  entity,
  place,
  recorded,
}: {
  rows: ReturnType<typeof linkedReceiptOutputs>;
  entity: string;
  place: (id: string) => string;
  recorded: boolean;
}) {
  const sources = [
    ...new Map(
      rows.flatMap((row) => row.sources).map((source) => [source.id, source]),
    ).values(),
  ];
  const locations = [
    ...new Set(
      rows.flatMap((row) => row.pieces.map((piece) => piece.location)),
    ),
  ];
  return (
    <section className="production-linked-receipt">
      <h2>{recorded ? "Finished items" : "Finished items to stock"}</h2>
      {rows.map(({ output, plan, sources, pieces }) =>
        recorded ? (
          pieces.map((piece) => (
            <div key={piece.id} className="production-linked-item">
              <RecordIdentity
                name={piece.barcode}
                detail={output.name + " · " + place(piece.location)}
              />
              <span>{/sets?/i.test(output.unit) ? "1 set" : "1 pc"}</span>
            </div>
          ))
        ) : (
          <div key={output.id} className="production-linked-item">
            <RecordIdentity
              name={output.name}
              detail={[
                ...new Set(sources.map((source) => source.reference)),
                plan.reference,
                pieces.map((piece) => piece.barcode).join(" / "),
              ].join(" · ")}
            />
            <span>
              {output.quantity} {output.unit}
            </span>
          </div>
        ),
      )}
      {recorded ? (
        sources.map((source) => (
          <a
            key={source.id}
            className="tf-review-value"
            href={`/sales/orders?id=${encodeURIComponent(source.id)}&entity=${encodeURIComponent(entity)}`}
          >
            <span>Linked Sales Order</span>
            <span>{source.reference}</span>
          </a>
        ))
      ) : (
        <div className="tf-review-value">
          <span>Receiving location</span>
          <span>{locations.map(place).join(" · ")}</span>
        </div>
      )}
      {!recorded && <h2>Materials reconciled</h2>}
      <div className="tf-review-value">
        <span>{recorded ? "Materials" : "Production inputs"}</span>
        <span>Reconciled</span>
      </div>
      {!recorded && (
        <div className="tf-review-value">
          <span>Still with worker</span>
          <span>0 outstanding</span>
        </div>
      )}
    </section>
  );
}
