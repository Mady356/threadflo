import { body, json, operatorRoute } from "@/lib/server/external-intelligence/http";
import { importRun } from "@/lib/server/external-intelligence/store";

export const dynamic = "force-dynamic";

/** Body: a threadflo.external-intelligence.run/v1 file. Replays return 200 already_imported. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return operatorRoute(request, async (op) => {
    const result = await importRun(op, (await context.params).id, await body(request));
    return json(result, result.status === "imported" ? 201 : 200);
  });
}
