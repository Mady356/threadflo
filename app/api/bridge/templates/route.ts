import { bridgeRoute } from "@/lib/bridge/routes";
import { saveTemplate } from "@/lib/bridge/service";

export const POST = bridgeRoute(async (ctx, body) => ({ template: await saveTemplate(ctx, null, body) }));
