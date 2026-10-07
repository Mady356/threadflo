import { agentRoute } from "@/lib/bridge/routes";
import { writeAgentLogs } from "@/lib/bridge/service";

export const POST = agentRoute(async (device, body) => writeAgentLogs(device, body.entries));
