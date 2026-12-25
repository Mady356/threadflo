import { NextRequest } from "next/server";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { answerTokenRequest, chatHost, chatMissing } from "@/lib/living-map/hq-chat-http";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A code or a refresh token for the next pair of tokens. The code, the PKCE verifier and the token are the only proof. */
export async function POST(req: NextRequest) {
  const config = chatHost(req);
  return config ? answerTokenRequest(req, config, hostedDatabase) : chatMissing();
}
