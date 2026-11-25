import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import {
  validOrderAttachment,
  type OrderAttachment,
} from "@/lib/threadflo/sales-order-attachments";
/** Exact immutable source metadata, not a URL or a media_assets identity. */
export function validExecutionAttachments(
  value: unknown,
): value is OrderAttachment[] {
  return (
    Array.isArray(value) &&
    value.length <= 16 &&
    new Set(value.map((a) => a?.id)).size === value.length &&
    value.every(
      (a) =>
        validOrderAttachment(a) &&
        Object.keys(a).sort().join(",") === "id,kind,mime,name,size",
    )
  );
}
/** Planning only. Stock lives in inventory_units and handovers use workspace.ts. */
export type InstructionSnapshot = {
  text: string;
  version: number;
  attachmentIds: string[];
  executionAttachments?: OrderAttachment[];
  sourceLineId?: string;
  sourceRevision?: number;
  sourceSnapshot?: Record<string, unknown>;
};
export type ProductionOrderItem = {
  id: string;
  description: string;
  productId?: string;
  quantity: number;
  unit: string;
  instructions: InstructionSnapshot;
};
export type ProductionOrder = {
  id: string;
  entity: string;
  reference: string;
  name: string;
  workType: string;
  due: string;
  /** Production-only contact/notes overrides; never edits the original Sales record. */
  contact?: string;
  internalNotes?: string;
  revision: number;
  status: "planned" | "closed";
  sourceVisitId?: string;
  sourceOrderId?: string;
  sourceReference?: string;
  customer?: { id: string; name: string; phone?: string };
  sourceRevision?: number;
  planningVersion?: 2;
  preferredWorkerId?: string;
  preferredWorker?: { id: string; name: string };
  /** Ephemeral actual-history read projection. Never an instruction snapshot. */
  workState?: "planned" | "active" | "issued" | "unavailable";
  sourceAllocations?: {
    orderId: string;
    lineId: string;
    revision: number;
    itemId: string;
    quantity: number;
    reference: string;
    customer: { id: string; name: string; phone?: string };
  }[];
  items: ProductionOrderItem[];
};
export type IssueOrderGroup = {
  id: string;
  orderId: string;
  orderRevision: number;
  /** Immutable at issue time; do not resolve instructions from today's order. */
  snapshot: ProductionOrder;
};
export function validateOrder(order: ProductionOrder) {
  if (
    !order.workType.trim() ||
    order.workType.length > 120 ||
    order.name.length > 200
  )
    throw Error("Choose a work type and a short order name");
  if (!order.items.length || order.items.length > 100)
    throw Error("Add between 1 and 100 planned items");
  if (new Set(order.items.map((i) => i.id)).size !== order.items.length)
    throw Error("Duplicate planned item");
  for (const item of order.items) {
    if (
      !item.description.trim() ||
      item.description.length > 500 ||
      !item.unit.trim() ||
      item.unit.length > 20
    )
      throw Error("Review planned item description and unit");
    if (
      !Number.isFinite(item.quantity) ||
      item.quantity <= 0 ||
      item.quantity > 1000000 ||
      Math.abs(item.quantity * 1000 - Math.round(item.quantity * 1000)) > 1e-6
    )
      throw Error("Review planned quantities");
    if (
      !["m", "kg", "g", "l"].includes(quantityUnit(item.unit)) &&
      !Number.isInteger(item.quantity)
    )
      throw Error("Pieces require whole quantities");
    if (
      !item.instructions ||
      !Number.isInteger(item.instructions.version) ||
      item.instructions.version < 1 ||
      item.instructions.text.length > 10000 ||
      !Array.isArray(item.instructions.attachmentIds) ||
      item.instructions.attachmentIds.length > 50
    )
      throw Error("Invalid instruction snapshot");
    if (
      item.instructions.executionAttachments !== undefined &&
      !validExecutionAttachments(item.instructions.executionAttachments)
    )
      throw Error("Invalid execution attachment snapshot");
  }
}
export function emptyOrder(entity: string): ProductionOrder {
  const id = crypto.randomUUID();
  return {
    id,
    entity,
    reference: `PRD/${id.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
    name: "",
    workType: "",
    due: "",
    revision: 0,
    status: "planned",
    items: [],
  };
}
