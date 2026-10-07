import { bridgeRoute } from "@/lib/bridge/routes";
import { syncJobAction } from "@/lib/bridge/service";

export const POST = bridgeRoute<{ id: string }>(async (ctx, body, { id }) => {
  const job = await syncJobAction(ctx, id, String(body.action));
  return { id: job.id, status: job.status };
});
