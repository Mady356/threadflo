import { NextRequest, NextResponse } from "next/server";
import { hostedHqChatGptReader } from "@/lib/observability/hosted-hq-chatgpt-config";
import { engineeringResponseHeaders } from "@/lib/observability/engineering-http";

export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  const reader = hostedHqChatGptReader();
  if (!reader || req.headers.get("host") !== new URL(reader.origin).host) {
    return new NextResponse(null, { status: 404, headers: engineeringResponseHeaders });
  }
  return NextResponse.json({
    resource: reader.resource, authorization_servers: [reader.issuer],
    bearer_methods_supported: ["header"], scopes_supported: ["openid", "offline_access"],
  }, { headers: engineeringResponseHeaders });
}
