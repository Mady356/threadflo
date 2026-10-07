import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError, disconnectErp, getErpConnection, makePrimary, saveMappings, syncErpNow, testErpConnection, updateErpConnection } from "@/lib/bridge/service";

export const GET = bridgeRoute<{ id: string }>(async (ctx, _body, { id }) => {
  const found = await getErpConnection(ctx, id);
  return found ?? Response.json({ error: "Not found" }, { status: 404 });
});

export const POST = bridgeRoute<{ id: string }>(async (ctx, body, { id }) => {
  switch (body.action) {
    case "update":
      await updateErpConnection(ctx, id, body);
      return { ok: true };
    case "mappings":
      await saveMappings(ctx, id, body.mappings);
      return { ok: true };
    case "primary":
      await makePrimary(ctx, id);
      return { ok: true };
    case "disconnect":
      await disconnectErp(ctx, id);
      return { ok: true };
    case "test":
      return { jobId: (await testErpConnection(ctx, id)).id };
    case "sync":
      return { jobs: (await syncErpNow(ctx, id)).map((j) => j.id) };
    default:
      throw new BridgeError("Unknown action.");
  }
});
