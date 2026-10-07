import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError, requestDiscovery, revokeDevice, updateDevice } from "@/lib/bridge/service";

export const POST = bridgeRoute<{ id: string }>(async (ctx, body, { id }) => {
  switch (body.action) {
    case "update":
      await updateDevice(ctx, id, { name: body.name, locationId: body.locationId });
      return { ok: true };
    case "revoke":
      await revokeDevice(ctx, id);
      return { ok: true };
    case "discover":
      await requestDiscovery(ctx, id);
      return { ok: true };
    default:
      throw new BridgeError("Unknown action.");
  }
});
