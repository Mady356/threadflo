import { json, operatorRoute } from "@/lib/server/external-intelligence/http";
import { reviewedFindings } from "@/lib/server/external-intelligence/store";

export const dynamic = "force-dynamic";

/** Read interface for other agents: founder-reviewed findings for one merchant. */
export async function GET(request: Request) {
  return operatorRoute(request, async () => json({ findings: await reviewedFindings(new URL(request.url).searchParams.get("merchant") || "") }));
}
