import { NextResponse } from "next/server";
import { bridgeErrorResponse, clientIp, readJson, requireBridgeContext } from "./context";
import { bridgeOrigin, threadfloAppOrigin } from "./host";
import { authenticateDevice, BridgeError, type AgentDevice } from "./service";
import type { BridgeContext } from "./types";

type Params = Record<string, string>;
type RouteContext<P extends Params> = { params: Promise<P> };

/**
 * Mutations from a browser must come from Threadflo or Bridge itself. Cookies
 * are SameSite=Lax already; this is a second, explicit check.
 */
function assertSameOrigin(request: Request) {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("origin");
  if (!origin) return; // non-browser clients (Threadflo server-to-server, mobile with bearer token)
  const self = new URL(request.url).origin;
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const allowed = new Set([self, bridgeOrigin(), threadfloAppOrigin()]);
  if (host) {
    allowed.add(`https://${host}`);
    allowed.add(`http://${host}`);
  }
  if (!allowed.has(origin)) throw new BridgeError("Request not allowed.", 403, "bad_origin");
}

/** Signed-in Threadflo user, scoped to their organisation. */
export function bridgeRoute<P extends Params = Params>(
  handler: (ctx: BridgeContext, body: Record<string, unknown>, params: P, request: Request) => Promise<unknown>,
) {
  return async (request: Request, context: RouteContext<P>) => {
    try {
      assertSameOrigin(request);
      const ctx = await requireBridgeContext();
      const body = request.method === "GET" ? {} : await readJson(request);
      const result = await handler(ctx, body, await context.params, request);
      return result instanceof Response ? result : NextResponse.json(result ?? { ok: true });
    } catch (error) {
      return bridgeErrorResponse(error);
    }
  };
}

/** A paired Bridge agent, authenticated with its short-lived device token. */
export function agentRoute<P extends Params = Params>(
  handler: (device: AgentDevice, body: Record<string, unknown>, params: P, meta: { ip: string | null }) => Promise<unknown>,
) {
  return async (request: Request, context: RouteContext<P>) => {
    try {
      const device = await authenticateDevice(request.headers.get("authorization"));
      const body = await readJson(request);
      const result = await handler(device, body, await context.params, { ip: clientIp(request) });
      return NextResponse.json(result ?? { ok: true }, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      return bridgeErrorResponse(error);
    }
  };
}
