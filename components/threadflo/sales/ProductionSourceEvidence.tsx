"use client";
import type { ProductionOrderItem } from "@/lib/production/orders";
import { validExecutionAttachments } from "@/lib/production/orders";
import {
  validOrderAttachment,
  orderAttachmentUrl,
} from "@/lib/threadflo/sales-order-attachments";
import { orderReferenceUrl } from "./OrderReferencePhotos";
import type { SalesOrderLine } from "@/lib/threadflo/sales-order";
/** Renders the frozen allocation, never today's customer request. API readers
 * independently prove the exact plan/item/allocation before issuing a URL. */
export function ProductionSourceEvidence({
  entity,
  plan,
  item,
}: {
  entity: string;
  plan: string;
  item: ProductionOrderItem;
}) {
  const source = item.instructions.sourceSnapshot,
    order = source?.sourceOrderId,
    line = item.instructions.sourceLineId;
  if (!source || typeof order !== "string" || !line) return null;
  const context = new URLSearchParams({
    productionOrder: plan,
    productionItem: item.id,
  });
  return (
    <>
      <SourceEvidenceLinks
        entity={entity}
        order={order}
        line={line}
        source={source}
        context={context}
      />
      {item.instructions.executionAttachments !== undefined ? (
        validExecutionAttachments(item.instructions.executionAttachments) ? (
          <div className="sales-v2-production-source-evidence">
            {item.instructions.executionAttachments.map((asset) => (
              <a
                key={asset.id}
                href={`/api/production/orders/media?${new URLSearchParams({ entity, order: plan, item: item.id, id: asset.id })}`}
                target="_blank"
                rel="noreferrer"
              >
                {asset.name} · execution {asset.kind}
              </a>
            ))}
          </div>
        ) : (
          <p role="status">
            Saved execution attachments could not be verified. No source is
            inferred.
          </p>
        )
      ) : null}
    </>
  );
}
/** Before a PRD exists the API independently proves current, unplanned Make
 * demand in this Production user's store. It does not grant general Sales read. */
export function PlanningSourceEvidence({
  entity,
  order,
  line,
}: {
  entity: string;
  order: string;
  line: SalesOrderLine;
}) {
  return (
    <SourceEvidenceLinks
      entity={entity}
      order={order}
      line={line.id}
      source={line as unknown as Record<string, unknown>}
      context={new URLSearchParams({ productionDemand: "1" })}
    />
  );
}
function SourceEvidenceLinks({
  entity,
  order,
  line,
  source,
  context,
}: {
  entity: string;
  order: string;
  line: string;
  source: Record<string, unknown>;
  context: URLSearchParams;
}) {
  const photos = Array.isArray(source.referenceAssets)
    ? source.referenceAssets.filter(
        (id): id is string => typeof id === "string",
      )
    : [];
  const attachments = Array.isArray(source.attachments)
    ? source.attachments.filter(validOrderAttachment)
    : [];
  return (
    <div className="sales-v2-production-source-evidence">
      {!photos.length && !attachments.length ? (
        <small>No original attachments on this source.</small>
      ) : null}
      {photos.map((asset) => (
        <a
          key={asset}
          href={`${orderReferenceUrl(entity, order, line, asset)}&${context}`}
          target="_blank"
          rel="noreferrer"
        >
          Open original reference photo
        </a>
      ))}
      {attachments.map((asset) => (
        <a
          key={asset.id}
          href={`${orderAttachmentUrl(entity, order, line, asset.id)}&${context}`}
          target="_blank"
          rel="noreferrer"
        >
          {asset.name} · {asset.kind}
        </a>
      ))}
    </div>
  );
}
