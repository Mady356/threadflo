import type { SalesOrder, SalesOrderLine } from "@/lib/threadflo/sales-order";
import { orderAttachmentUrl } from "@/lib/threadflo/sales-order-attachments";
import { orderReferenceUrl } from "./OrderReferencePhotos";

const attachmentName = {
  photo: "photo",
  video: "video",
  voice: "voice note",
  measurement: "measurements",
} as const;

/** What the customer asked for on a custom item: instructions and the files saved with them. */
export function OrderLineRequest({
  order,
  line,
}: {
  order: SalesOrder;
  line: SalesOrderLine;
}) {
  const request = [line.code, line.colour, line.size, line.instructions]
    .filter(Boolean)
    .join(" · ");
  const files = [
    ...(line.referenceAssets || []).map((asset, index) => ({
      id: asset,
      name: "Open reference photo " + (index + 1),
      href: orderReferenceUrl(order.entity, order.id, line.id, asset),
    })),
    ...(line.attachments || []).map((file) => ({
      id: file.id,
      name: "Open " + attachmentName[file.kind],
      href: orderAttachmentUrl(order.entity, order.id, line.id, file.id),
    })),
  ];
  if (line.kind !== "custom" || (!request && !files.length)) return null;
  return (
    <div className="order-line-request">
      {request ? <p>{request}</p> : null}
      {files.map((file) => (
        <a
          key={file.id}
          className="tf-inline-add-action"
          href={file.href}
          target="_blank"
          rel="noreferrer"
        >
          {file.name} ›
        </a>
      ))}
    </div>
  );
}
