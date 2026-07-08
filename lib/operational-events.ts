import type { RawDataEvent } from "@/lib/os-types";
import type { CreateOperationalEventInput, OperationalEvent, OperationalLinkedRecords } from "./operational-events-types";

export type { CreateOperationalEventInput, OperationalEvent, OperationalLinkedRecords } from "./operational-events-types";

export function createOperationalEvent(input: CreateOperationalEventInput): OperationalEvent {
  const linked: OperationalLinkedRecords = input.linkedRecords || {};
  const created_at = input.createdAt || new Date().toISOString();
  return {
    id: input.id || `oe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    business_id: input.businessId,
    event_type: input.eventType,
    linked_item_master_id: linked.linked_item_master_id || null,
    title: input.title,
    description: input.description || null,
    linked_product_passport_id: linked.linked_product_passport_id || null,
    linked_product_version_id: linked.linked_product_version_id || null,
    linked_person_profile_id: linked.linked_person_profile_id || null,
    linked_customer_passport_id: linked.linked_customer_passport_id || null,
    linked_supplier_id: linked.linked_supplier_id || null,
    linked_invoice_id: linked.linked_invoice_id || null,
    linked_invoice_line_id: linked.linked_invoice_line_id || null,
    linked_job_issue_id: linked.linked_job_issue_id || null,
    linked_job_issue_line_id: linked.linked_job_issue_line_id || null,
    linked_inventory_movement_id: linked.linked_inventory_movement_id || null,
    linked_cart_id: linked.linked_cart_id || null,
    linked_sale_id: linked.linked_sale_id || null,
    linked_task_id: linked.linked_task_id || null,
    created_by_user_id: input.createdByUserId || null,
    assigned_user_id: input.assignedUserId || null,
    assigned_role: input.assignedRole || null,
    before_state: input.beforeState || null,
    after_state: input.afterState || null,
    metadata: input.metadata || null,
    created_at,
    source: input.source || null,
  };
}

export function rawEventToOperationalEvent(raw: RawDataEvent, businessId = "business-default"): OperationalEvent | null {
  const payload = raw.normalized_payload || raw.raw_payload || {};
  const productId = String(
    payload.product_id
    || payload.product_passport_id
    || (raw.entity_type === "product" ? raw.entity_id : "")
    || "",
  ) || null;

  return createOperationalEvent({
    id: raw.id,
    businessId,
    eventType: raw.event_type,
    title: raw.notes || raw.event_type.replaceAll("_", " "),
    description: raw.notes || null,
    linkedRecords: {
      linked_product_passport_id: productId,
      linked_product_version_id: payload.product_version_id ? String(payload.product_version_id) : null,
      linked_invoice_id: payload.purchase_id ? String(payload.purchase_id) : raw.entity_type === "purchase_entry" ? raw.entity_id : null,
      linked_job_issue_id: payload.job_issue_id ? String(payload.job_issue_id) : null,
      linked_sale_id: payload.sale_id ? String(payload.sale_id) : null,
      linked_inventory_movement_id: raw.entity_type === "inventory_movement" ? raw.entity_id : null,
    },
    createdByUserId: raw.actor_user_id || null,
    afterState: payload as Record<string, unknown>,
    metadata: { entity_type: raw.entity_type, entity_id: raw.entity_id, source: raw.source },
    createdAt: raw.created_at,
    source: raw.source,
  });
}

export function mergeOperationalEvents(
  persisted: OperationalEvent[],
  rawEvents: RawDataEvent[],
  businessId: string,
): OperationalEvent[] {
  const byId = new Map<string, OperationalEvent>();
  rawEvents.forEach((raw) => {
    const mapped = rawEventToOperationalEvent(raw, businessId);
    if (mapped) byId.set(mapped.id, mapped);
  });
  persisted.forEach((event) => byId.set(event.id, event));
  return Array.from(byId.values()).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function getOperationalEventsForProduct(events: OperationalEvent[], productPassportId: string) {
  return events.filter((event) => event.linked_product_passport_id === productPassportId);
}

export function getOperationalEventsForProfile(events: OperationalEvent[], profileId: string) {
  return events.filter((event) =>
    event.linked_person_profile_id === profileId
    || event.assigned_user_id === profileId
    || event.created_by_user_id === profileId,
  );
}

export function getOperationalEventsForCustomer(events: OperationalEvent[], customerPassportId: string) {
  return events.filter((event) => event.linked_customer_passport_id === customerPassportId);
}

export function operationalEventToLogInput(event: OperationalEvent) {
  return {
    entity_type: event.linked_product_passport_id ? "product" : "operational_event",
    entity_id: event.linked_product_passport_id || event.id,
    event_type: event.event_type,
    actor_user_id: event.created_by_user_id || undefined,
    source: event.source || "operational_ledger",
    raw_payload: {
      operational_event_id: event.id,
      ...event.metadata,
      linked_records: {
        item_master_id: event.linked_item_master_id,
        product_passport_id: event.linked_product_passport_id,
        product_version_id: event.linked_product_version_id,
        invoice_id: event.linked_invoice_id,
        job_issue_id: event.linked_job_issue_id,
        sale_id: event.linked_sale_id,
      },
    },
    normalized_payload: event.after_state || undefined,
    notes: event.title,
  };
}
