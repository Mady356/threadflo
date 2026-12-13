import { json, operatorRoute } from "@/lib/server/external-intelligence/http";
import { decisionPack } from "@/lib/server/external-intelligence/decisions";

export const dynamic = "force-dynamic";

/** Read-only: combined internal + external decision investigations (founder only). */
export async function GET(request: Request) {
  return operatorRoute(request, async () => {
    const business = new URL(request.url).searchParams.get("merchant");
    const pack = decisionPack();
    return json(business ? { ...pack, cases: pack.cases.filter((c) => c.business.id === business) } : pack);
  });
}
