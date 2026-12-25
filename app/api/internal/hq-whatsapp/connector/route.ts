import type { NextRequest } from "next/server";
import { connectorAccount, handleConnector, maximumConnectorBytes } from "@/lib/communication-pilot/connector";
import { hqWhatsAppStore, reply } from "@/lib/communication-pilot/http";
import { pilotEnabled } from "@/lib/communication-pilot/service";
import { readEngineeringCommand } from "@/lib/observability/engineering-http";

// The hosted HQ database is in the US; keep HQ functions next to it.
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** HQ's own WhatsApp connector on a founder's Mac. The key is checked before the body is read. */
export async function POST(req: NextRequest) {
  const store = pilotEnabled() ? hqWhatsAppStore(req) : null;
  if (!store) return reply(404, JSON.stringify({ error: "not_found" }));
  try {
    const account = await connectorAccount(store, req.headers.get("authorization"));
    if (!account) return reply(401, JSON.stringify({ error: "unauthorized" }));
    const body = await readEngineeringCommand(req, maximumConnectorBytes).catch(() => null);
    const r = await handleConnector(store, account, body);
    return reply(r.status, JSON.stringify(r.body));
  } catch (e) {
    // Not stored: the Mac keeps it and tries again. Never log the payload.
    console.error("[hq-whatsapp] connector storage failed", (e as { code?: unknown })?.code ?? (e as Error)?.name);
    return reply(503, JSON.stringify({ error: "unavailable" }));
  }
}
