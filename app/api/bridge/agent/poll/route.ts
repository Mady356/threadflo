import { agentRoute } from "@/lib/bridge/routes";
import { poll } from "@/lib/bridge/service";

// Long-poll: holds up to 20s waiting for work, so the agent keeps one request
// open at a time instead of hammering the API.
export const maxDuration = 30;
export const dynamic = "force-dynamic";

export const POST = agentRoute(async (device, body) => poll(device, { waitSeconds: Number(body.waitSeconds) || 0, maxJobs: Number(body.maxJobs) || 5 }));
