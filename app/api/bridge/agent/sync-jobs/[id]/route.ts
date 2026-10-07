import { agentRoute } from "@/lib/bridge/routes";
import { reportSyncJob } from "@/lib/bridge/service";

export const POST = agentRoute<{ id: string }>(async (device, body, { id }) => reportSyncJob(device, id, body));
