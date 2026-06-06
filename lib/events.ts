import type { BusinessEvent } from "@/lib/types";

export function createEvent(input: Omit<BusinessEvent, "id" | "created_at">): BusinessEvent {
  const entityType = input.entity_type ?? (input.product_id ? "product" : "system");
  const entityId = input.entity_id ?? input.product_id ?? null;
  const actor = input.actor_user_id ?? input.user_id;
  return {
    ...input,
    id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    created_at: new Date().toISOString(),
    entity_type: entityType,
    entity_id: entityId,
    actor_user_id: actor,
    source: input.source ?? "workflow_app",
    raw_payload: input.raw_payload ?? input.event_data,
    normalized_payload: input.normalized_payload ?? input.event_data
  };
}
