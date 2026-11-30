import { requireSourceMigration } from "@/lib/bridge/migration/access";
import { after } from "next/server";
import { pumpZohoHistory } from "@/lib/bridge/migration/source-reader";
import { publishShopHistory } from "@/lib/bridge/migration/service";
import { bridgeRoute } from "@/lib/bridge/routes";
import {
  migrationCommand,
  migrationState,
} from "@/lib/bridge/migration/service";
export const runtime = "nodejs";
export const maxDuration = 300;
export const GET = bridgeRoute(async (ctx, _body, _params, request) => {
  await requireSourceMigration(ctx.businessId);
  const q = new URL(request.url).searchParams;
  const state = await migrationState(
    ctx,
    q.get("company") || undefined,
    q.get("search") || "",
    undefined,
    q.get("after") || undefined,
    q.get("document") || undefined,
    q.get("bills") || "",
    q.get("billAfter") || undefined,
  );
  const pending = state.captures?.find(
    (r: Record<string, any>) =>
      r.status === "reading" && r.requested_by === ctx.userId,
  );
  if (pending)
    after(async () => {
      try {
        if (state.company?.provider === "zoho_books")
          await pumpZohoHistory(ctx, pending.id);
        else
          await publishShopHistory(
            ctx,
            state.company!.connection_id,
            pending.source_run,
          );
      } catch {
        /* Retained capture remains visible for review/retry. */
      }
    });
  return Response.json(state, {
    headers: { "Cache-Control": "private, no-store" },
  });
});
export const POST = bridgeRoute(async (ctx, body) => {
  await requireSourceMigration(ctx.businessId);
  return migrationCommand(ctx, body);
});
