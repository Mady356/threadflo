import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError } from "@/lib/bridge/service";
import {
  startShopImport,
  shopImportState,
  approveShopImport,
  importShopMaster,
} from "@/lib/bridge/shop-import";
export const GET = bridgeRoute<{ id: string }>(
  async (ctx, _body, { id }, request) => {
    const q = new URL(request.url).searchParams;
    return Response.json(
      await shopImportState(
        ctx,
        id,
        q.get("run") || undefined,
        q.get("dataset") || undefined,
        q.get("after") || undefined,
        q.get("search") || undefined,
        q.get("recordId") || undefined,
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  },
);
export const POST = bridgeRoute<{ id: string }>(async (ctx, body, { id }) => {
  if (body.action === "master") return importShopMaster(ctx, id, body);
  if (body.action === "scan")
    return startShopImport(
      ctx,
      id,
      String(body.requestId || ""),
      String(body.asOf || ""),
      body.fromDate === undefined ? undefined : String(body.fromDate),
    );
  if (body.action === "approve" && body.confirm === true)
    return approveShopImport(
      ctx,
      id,
      String(body.runId || ""),
      String(body.reportHash || ""),
    );
  throw new BridgeError("Unknown shop import action.");
});
