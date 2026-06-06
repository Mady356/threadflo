import type { LogEventInput } from "@/lib/backend-types";
import { insertRow, selectRows } from "@/services/db";

export async function logActivity(input: {
  business_group_id: string;
  entity_type: string;
  entity_id?: string | null;
  action: string;
  actor_user_id?: string | null;
  summary: string;
  active_phase?: string | null;
}) {
  return insertRow("activity_log", input, "act");
}

export async function logEvent(input: LogEventInput) {
  const raw = await insertRow("raw_data_events", input, "raw");
  await logActivity({
    business_group_id: input.business_group_id,
    entity_type: input.entity_type,
    entity_id: input.entity_id,
    action: input.event_type,
    actor_user_id: input.actor_user_id,
    summary: input.notes || input.event_type.replaceAll("_", " "),
    active_phase: input.active_phase,
  });
  return raw;
}

export async function getActivityFeed(business_group_id: string) {
  return selectRows("activity_log", { business_group_id });
}

export const eventService = { logEvent, logActivity, getActivityFeed };
