import { commsRoute } from "@/lib/communications/http";
import { inbox } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const GET = commsRoute(async (actor, request) => {
  const url = new URL(request.url);
  return { rows: await inbox(actor, { needsAction: url.searchParams.get("filter") !== "all", q: url.searchParams.get("q") || "" }) };
});
