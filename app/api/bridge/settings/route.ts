import { bridgeRoute } from "@/lib/bridge/routes";
import { getSettingsPage, saveSettings } from "@/lib/bridge/service";

export const GET = bridgeRoute(async (ctx) => getSettingsPage(ctx));
export const PUT = bridgeRoute(async (ctx, body) => ({ settings: await saveSettings(ctx, body) }));
