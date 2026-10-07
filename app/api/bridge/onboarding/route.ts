import { bridgeRoute } from "@/lib/bridge/routes";
import { saveOnboarding } from "@/lib/bridge/service";

export const POST = bridgeRoute(async (ctx, body) => {
  await saveOnboarding(ctx, { selection: body.selection, complete: body.complete === true });
  return { ok: true };
});
