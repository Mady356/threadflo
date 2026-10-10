import type { Job } from "@/lib/production/workspace";
import { commsConfigured, commsDB } from "./db";
import { projectProductionEvent } from "./production";
import { scheduleCommsWork } from "./worker";

/**
 * Entry points business modules call after their own commit succeeds.
 * Purchase/Sales hooks will sit beside this one (see ./modules.ts).
 */
export async function onProductionCommitted(p: { group: string; eventId: string; action: string; job: Job; payload: Record<string, any>; at: string }) {
  if (!commsConfigured()) return;
  await projectProductionEvent(commsDB(), { ...p, snapshot: "commit" });
  scheduleCommsWork();
}
