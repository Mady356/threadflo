import { agentRoute } from "@/lib/bridge/routes";
import { heartbeat } from "@/lib/bridge/service";

export const POST = agentRoute(async (device, body, _params, { ip }) => heartbeat(device, body, ip));
