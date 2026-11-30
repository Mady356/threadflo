import { pumpScheduledSourceReads } from "@/lib/bridge/migration/source-reader";
import { after } from "next/server";
import { pumpShopImports } from "@/lib/bridge/shop-import";
import { agentRoute } from "@/lib/bridge/routes";
import { poll } from "@/lib/bridge/service";
import { pumpAutomation } from "@/lib/bridge/automation";

// Long-poll: holds up to 20s waiting for work, so the agent keeps one request
// open at a time instead of hammering the API.
export const maxDuration = 30;
export const dynamic = "force-dynamic";

export const POST = agentRoute(async (device, body) => {
  // Import pages are durable and resumable. Keep scanning outside the response
  // path so a large historical read cannot delay print/financial job delivery.
  after(async () => {
    await pumpShopImports(device).catch(() => undefined);
    await pumpScheduledSourceReads("tally",device).catch(()=>undefined);
  });
  // Failures must not prevent independent printer work. Durable evidence/outbox
  // remains available for the next poll and desktop review.
  let automationError: string | null = null;
  try {
    await pumpAutomation(device);
  } catch {
    automationError =
      "Tally automation needs attention. Check migration 064 and the review queue.";
  }
  return {
    ...(await poll(device, {
      waitSeconds: automationError
        ? 0
        : Math.min(Number(body.waitSeconds) || 0, 10),
      maxJobs: Number(body.maxJobs) || 5,
    })),
    automationError,
  };
});
