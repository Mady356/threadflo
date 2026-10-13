import { agentRoute } from "@/lib/bridge/routes";
import { desktopWorkspace } from "@/lib/bridge/desktop-workspace";
export const POST = agentRoute((device, body) => desktopWorkspace(device, body));
