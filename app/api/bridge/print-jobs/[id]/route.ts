import { bridgeRoute } from "@/lib/bridge/routes";
import { getPrintRequest, printJobAction } from "@/lib/bridge/service";

export const GET = bridgeRoute<{ id: string }>(async (ctx, _body, { id }) => {
  const found = await getPrintRequest(ctx, id);
  return found ?? Response.json({ error: "Not found" }, { status: 404 });
});

export const POST = bridgeRoute<{ id: string }>(async (ctx, body, { id }) => {
  const job = await printJobAction(ctx, id, String(body.action), typeof body.mode === "string" ? body.mode : undefined);
  return { id: job.id, status: job.status };
});
