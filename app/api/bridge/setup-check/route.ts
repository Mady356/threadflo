import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError } from "@/lib/bridge/service";
import { confirmSetupCheck, getSetupCheck, nudgeSetupCheck, printSetupCheck } from "@/lib/bridge/setup-check";

const printerParam = (value: unknown) => (typeof value === "string" && /^[\w-]{1,64}$/.test(value) ? value : undefined);

export const GET = bridgeRoute(async (ctx, _body, _params, request) =>
  getSetupCheck(ctx, printerParam(new URL(request.url).searchParams.get("printer"))));

export const POST = bridgeRoute(async (ctx, body) => {
  switch (body.action) {
    case "print":
      await printSetupCheck(ctx, printerParam(body.printerId));
      break;
    case "confirm":
      await confirmSetupCheck(ctx, body);
      break;
    case "nudge":
      await nudgeSetupCheck(ctx, body);
      break;
    default:
      throw new BridgeError("Unknown action.");
  }
  return getSetupCheck(ctx, printerParam(body.printerId));
});
