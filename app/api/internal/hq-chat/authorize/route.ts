import { NextRequest } from "next/server";
import { hostedDatabase } from "@/lib/living-map/hosted-ledger";
import { answerConsent, chatHost, chatMissing } from "@/lib/living-map/hq-chat-http";
import { requireEngineeringFounder } from "@/lib/observability/engineering-access";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The founder's Allow or Cancel on the consent page, from their own signed-in browser. */
export async function POST(req: NextRequest) {
  const config = chatHost(req);
  const founder = config && await requireEngineeringFounder();
  return config && founder ? answerConsent(req, config, founder, hostedDatabase) : chatMissing();
}
