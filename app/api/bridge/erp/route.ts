import { bridgeRoute } from "@/lib/bridge/routes";
import { createErpConnection, listErpConnections } from "@/lib/bridge/service";

export const GET = bridgeRoute(async (ctx) => listErpConnections(ctx));
export const POST = bridgeRoute(async (ctx, body) => {
  const connection = await createErpConnection(ctx, body);
  return { id: connection.id };
});
