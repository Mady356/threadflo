import { bridgeRoute } from "@/lib/bridge/routes";
import { syncAllNow } from "@/lib/bridge/service";

export const POST = bridgeRoute(async (ctx) => syncAllNow(ctx));
