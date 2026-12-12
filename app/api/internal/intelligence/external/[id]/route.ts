import { json, operatorRoute } from "@/lib/server/external-intelligence/http";
import { investigationView } from "@/lib/server/external-intelligence/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return operatorRoute(request, async () => json(await investigationView((await context.params).id)));
}
