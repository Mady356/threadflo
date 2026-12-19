import { NextResponse } from "next/server";
import { requireOperatorUser } from "@/lib/observability/access";
import { InvalidMetricScope, parseMetricBusinessId } from "@/lib/living-map/metric-reads";

type Operator = { id: string };
export type OperatorResolver = () => Promise<Operator | null>;

const NO_STORE = { "cache-control": "no-store" };

export function livingMapJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** Internal Living Map routes. Anyone who is not a listed operator gets the same 404 as a missing route. */
export async function withOperator(handler: (operator: Operator) => Promise<Response>, resolve: OperatorResolver = requireOperatorUser) {
  const operator = await resolve().catch(() => null);
  if (!operator) return livingMapJson({ error: "Not found" }, 404);
  try {
    return await handler(operator);
  } catch (error) {
    if (error instanceof InvalidMetricScope) return livingMapJson({ error: error.message }, 400);
    return livingMapJson({ error: "The Living Map is unavailable right now." }, 503);
  }
}

export function withMetricQuery(
  request: Request, acceptsBusiness: boolean,
  handler: (options: { days: string | null; businessId?: string }) => Promise<Response>,
  resolve?: OperatorResolver,
) {
  return withOperator(async () => {
    const query = new URL(request.url).searchParams;
    const ids = query.getAll("businessId");
    if (ids.length && !acceptsBusiness) throw new InvalidMetricScope("This view is global. Omit businessId.");
    if (ids.length > 1) throw new InvalidMetricScope("Provide at most one businessId.");
    return handler({ days: query.get("days"), businessId: parseMetricBusinessId(ids[0]) });
  }, resolve);
}

/** Route params arrive percent-encoded or decoded depending on the caller. */
export function nodeIdParam(raw: string) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
