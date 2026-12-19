import { NextRequest, NextResponse } from "next/server";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { engineeringResponseHeaders, readEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedClientPrincipal, withHostedLedger } from "@/lib/living-map/hosted-ledger";
import { componentRegistry } from "@/lib/living-map/component-workspace-server";
import { id, object } from "@/lib/living-map/scoped-session-schema";
import { sessionCommand, sessionFor, sessionView } from "@/lib/living-map/scoped-session-service";
import { callTool, initialization, scopedTools, toolList } from "@/lib/living-map/scoped-mcp.mjs";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = engineeringResponseHeaders;
const readTools = ["read_session", "read_goal"];
const writeTools = ["propose_assessment", "submit_for_founder_approval"];
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];

export async function POST(req: NextRequest) {
  const config = hostedHqConfig();
  if (!config || req.headers.get("host") !== new URL(config.origin).host) return new NextResponse(null, { headers, status: 404 });
  // This endpoint is for server-to-server credentials, never for browser cookies.
  if (req.headers.has("origin")) return new NextResponse(null, { headers, status: 403 });
  const protocol = req.headers.get("mcp-protocol-version");
  if (protocol && !versions.includes(protocol)) return new NextResponse(null, { headers, status: 400 });

  let actor;
  try { actor = await hostedClientPrincipal(req.headers.get("authorization")); }
  catch { return new NextResponse(null, { headers, status: 503 }); }
  if (!actor?.session) return new NextResponse(null, { status: 401, headers: { ...headers, "WWW-Authenticate": "Bearer" } });
  if (!req.headers.get("content-type")?.startsWith("application/json")) return new NextResponse(null, { status: 415, headers });

  const respond = (id: unknown, value: unknown, status = 200) =>
    NextResponse.json({ jsonrpc: "2.0", id, ...(value as object) }, { headers, status });
  const message = await readEngineeringCommand(req, 24 * 1024).catch(() => null);
  if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0" ||
      typeof message.method !== "string" || (Object.hasOwn(message, "id") &&
        !["string", "number"].includes(typeof message.id))) {
    return respond(null, { error: { code: -32600, message: "Invalid request" } }, 400);
  }
  if (!Object.hasOwn(message, "id")) return new NextResponse(null, { status: 202, headers });
  if (message.method === "initialize") return respond(message.id, { result: initialization(message.params) });
  if (message.method === "ping") return respond(message.id, { result: {} });

  const scoped = actor;
  const request = (search?: Record<string, unknown> | null, body?: Record<string, unknown>) => {
    const sessionId = id(body ? body.session : object(search, ["session"]).session);
    // Enforce the one approved session before querying or calling the service.
    if (sessionId !== scoped.session) throw new Error("not_found");
    const registry = componentRegistry();
    return withHostedLedger(Boolean(body), (store, goals) => {
      const session = sessionFor(store, scoped, sessionId);
      if (body) sessionCommand(store, goals, scoped, registry, body);
      return sessionView(store, goals, scoped, body ? sessionFor(store, scoped, sessionId) : session, registry);
    });
  };
  const tools = scopedTools(request);
  const allowed = scoped.write?.length ? [...readTools, ...writeTools] : readTools;
  if (message.method === "tools/list") {
    return respond(message.id, { result: { tools: toolList(tools).filter(tool => allowed.includes(tool.name)) } });
  }
  if (message.method === "tools/call" && allowed.includes(message.params?.name)) {
    return respond(message.id, { result: await callTool(tools, message.params.name, message.params.arguments) });
  }
  return respond(message.id, { error: { code: -32601, message: "Method or tool unavailable" } });
}
