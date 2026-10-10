import { commsRoute } from "@/lib/communications/http";
import { connectionAction, connectionSettings } from "@/lib/communications/service";
export const dynamic = "force-dynamic";
export const GET = commsRoute((actor) => connectionSettings(actor));
export const POST = commsRoute((actor, _r, _p, body) => connectionAction(actor, String(body.action || "")));
