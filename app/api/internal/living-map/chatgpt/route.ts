import { NextRequest, NextResponse } from "next/server";
import { hostedHqChatGptReader, hqChatGptMetadataPath } from "@/lib/observability/hosted-hq-chatgpt-config";
import { engineeringResponseHeaders as headers, readEngineeringCommand } from "@/lib/observability/engineering-http";
import { hostedHqChatGptTools, verifiedHostedHqChatGptUser } from "@/lib/living-map/hosted-hq-chatgpt";
import { withHostedLedger } from "@/lib/living-map/hosted-ledger";
import { callTool, initialization, toolList } from "@/lib/living-map/scoped-mcp.mjs";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ToolName = keyof typeof hostedHqChatGptTools;
const scopedTools = new Set<ToolName>(["list_sessions", "read_session", "read_goal"]);
const protocols = ["2025-11-25", "2025-06-18", "2025-03-26"];

export async function POST(req: NextRequest) {
  const reader = hostedHqChatGptReader();
  if (!reader || req.headers.get("host") !== new URL(reader.origin).host)
    return new NextResponse(null, { headers, status: 404 });
  const origin = req.headers.get("origin");
  if (origin && origin !== "https://chatgpt.com") return new NextResponse(null, { headers, status: 403 });
  const protocol = req.headers.get("mcp-protocol-version");
  if (protocol && !protocols.includes(protocol)) return new NextResponse(null, { headers, status: 400 });
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return new NextResponse(null, { headers, status: 415 });

  const message = await readEngineeringCommand(req, 12 * 1024).catch(() => null);
  const respond = (id: unknown, value: object, status = 200) =>
    NextResponse.json({ jsonrpc: "2.0", id, ...value }, { headers, status });
  if (!message || typeof message !== "object" || Array.isArray(message) || message.jsonrpc !== "2.0" ||
      typeof message.method !== "string" || (Object.hasOwn(message, "id") &&
        !["string", "number"].includes(typeof message.id))) {
    return respond(null, { error: { code: -32600, message: "Invalid request" } }, 400);
  }
  if (!Object.hasOwn(message, "id")) return new NextResponse(null, { headers, status: 202 });
  if (message.method === "initialize") return respond(message.id, { result: initialization(message.params) });
  if (message.method === "ping") return respond(message.id, { result: {} });
  if (message.method === "tools/list") {
    // The unauthenticated catalog contains only schemas; requests for HQ data authenticate separately.
    const tools = toolList(hostedHqChatGptTools).map(tool => ({
      ...tool, securitySchemes: [{ type: "oauth2", scopes: ["openid", "offline_access"] }],
      _meta: { securitySchemes: [{ type: "oauth2", scopes: ["openid", "offline_access"] }] },
    }));
    return respond(message.id, { result: { tools } });
  }
  if (message.method !== "tools/call" || !scopedTools.has(message.params?.name)) {
    return respond(message.id, { error: { code: -32601, message: "Method or tool unavailable" } });
  }
  const owner = await verifiedHostedHqChatGptUser(req.headers.get("authorization"), reader.issuer);
  if (!owner) {
    const challenge = `Bearer resource_metadata="${reader.origin}${hqChatGptMetadataPath}", scope="openid offline_access", error="invalid_token"`;
    return respond(message.id, { result: { isError: true,
      content: [{ type: "text", text: "Connect your founder account to read this HQ session." }],
      _meta: { "mcp/www_authenticate": [challenge] },
    } });
  }
  try {
    const name = message.params.name as ToolName;
    const result = await withHostedLedger(false, (store, goals) => callTool({
      [name]: { run: (input: unknown) => hostedHqChatGptTools[name].run(input, { store, goals, owner, home: reader.home }) },
    }, name, message.params.arguments));
    return respond(message.id, { result });
  } catch {
    return respond(message.id, { error: { code: -32000, message: "HQ session data is temporarily unavailable" } }, 503);
  }
}
