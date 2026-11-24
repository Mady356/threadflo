import {
  validOrderAttachment,
  type OrderAttachment,
} from "@/lib/threadflo/sales-order-attachments";

export type PendingPlanMediaScope = {
  entity: string;
  order: string;
  line: string;
  revision: number;
};
export type PendingPlanOriginal = PendingPlanMediaScope & {
  version: 1;
  attachment: OrderAttachment;
  sha256: string;
  status: "pending" | "stored";
};
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Local recovery is a source-scoped original upload, never a plan command or
 * permission grant. Corrupt or foreign entries fail closed, not silently reset. */
export function readPendingPlanOriginal(
  value: unknown,
  scope: PendingPlanMediaScope,
): PendingPlanOriginal {
  if (!value || typeof value !== "object")
    throw Error(
      "Retained original is unreadable. Keep this device and resolve it before attaching another file.",
    );
  const v = value as PendingPlanOriginal;
  if (
    v.version !== 1 ||
    ![v.entity, v.order, v.line].every(
      (id) => typeof id === "string" && uuid.test(id),
    ) ||
    v.entity !== scope.entity ||
    v.order !== scope.order ||
    v.line !== scope.line ||
    !Number.isInteger(v.revision) ||
    v.revision < 1 ||
    v.revision !== scope.revision ||
    !validOrderAttachment(v.attachment) ||
    !/^[a-f0-9]{64}$/.test(v.sha256) ||
    !["pending", "stored"].includes(v.status)
  )
    throw Error(
      "Retained original belongs to a different or changed source. Keep it for recovery; no plan has been created.",
    );
  return v;
}

export function samePlanOriginal(
  original: PendingPlanOriginal,
  attachment: OrderAttachment,
  sha256: string,
) {
  return (
    original.sha256 === sha256 &&
    original.attachment.id === attachment.id &&
    original.attachment.kind === attachment.kind &&
    original.attachment.name === attachment.name &&
    original.attachment.mime === attachment.mime &&
    original.attachment.size === attachment.size
  );
}

export function validPlanExecutionAttachments(
  value: unknown,
): value is OrderAttachment[] {
  return (
    Array.isArray(value) &&
    value.length <= 16 &&
    value.every(
      (a) =>
        validOrderAttachment(a) &&
        Object.keys(a).length === 5 &&
        Object.keys(a).every((key) =>
          ["id", "kind", "name", "mime", "size"].includes(key),
        ),
    ) &&
    new Set(value.map((a) => a.id)).size === value.length
  );
}
