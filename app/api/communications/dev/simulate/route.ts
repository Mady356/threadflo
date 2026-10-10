import { commsRoute } from "@/lib/communications/http";
import { CommsError } from "@/lib/communications/core";
import { simulateChoices, simulateInbound } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
/** Local test provider only: the latest question's reply options. */
export const GET = commsRoute(async (actor, request) => {
  const id = new URL(request.url).searchParams.get("conversation");
  if (!id) throw new CommsError("Conversation required.");
  return simulateChoices(actor, id);
});
/** Local test provider only: act as the worker or report a delivery status. */
export const POST = commsRoute((actor, _r, _p, body) => simulateInbound(actor, { ...body, kind: String(body.kind || "inbound") }));
