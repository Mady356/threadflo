import { body, json, operatorRoute } from "@/lib/server/external-intelligence/http";
import { createInvestigation, listInvestigations, listMerchants } from "@/lib/server/external-intelligence/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return operatorRoute(request, async () => {
    const merchant = new URL(request.url).searchParams.get("merchant") || undefined;
    const [investigations, merchants] = await Promise.all([listInvestigations(merchant), listMerchants()]);
    return json({ investigations, merchants });
  });
}

export async function POST(request: Request) {
  return operatorRoute(request, async (op) => json(await createInvestigation(op, await body(request)), 201));
}
