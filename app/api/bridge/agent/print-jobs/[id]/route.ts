import { agentRoute } from "@/lib/bridge/routes";
import { reportPrintJob } from "@/lib/bridge/service";

export const POST = agentRoute<{ id: string }>(async (device, body, { id }) => reportPrintJob(device, id, body));
