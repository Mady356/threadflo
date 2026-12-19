import { body, json, operatorRoute } from "@/lib/server/external-intelligence/http";
import { recordReview } from "@/lib/server/external-intelligence/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return operatorRoute(request, async (op) => json(await recordReview(op, (await context.params).id, await body(request)), 201));
}
