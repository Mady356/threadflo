import { bridgeRoute } from "@/lib/bridge/routes";
import { getJobDetail } from "@/lib/bridge/service";

export const GET = bridgeRoute<{ source: string; id: string }>(async (ctx, _body, { source, id }) => {
  const detail = source === "print" || source === "sync" ? await getJobDetail(ctx, source, id) : null;
  return detail ?? Response.json({ error: "Not found" }, { status: 404 });
});
