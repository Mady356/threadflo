import { insertRow, requireFields, selectRows } from "@/services/db";

export async function createContextThread(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "thread_type", "title"], "Context thread");
  return insertRow("context_threads", { visibility: "private_internal", ...input }, "thread");
}

export async function addThreadMessage(input: Record<string, unknown>) {
  requireFields(input, ["thread_id", "sender_user_id", "message_type"], "Thread message");
  return insertRow("thread_messages", { metadata: {}, ...input }, "msg");
}

export async function getThreadForEntity(linked_entity_type: string, linked_entity_id: string) {
  return selectRows("context_threads", { linked_entity_type, linked_entity_id });
}

export const threadService = { createContextThread, addThreadMessage, getThreadForEntity };
