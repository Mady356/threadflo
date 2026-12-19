import { livingMapJson, withOperator } from "@/lib/living-map/http";
import { assessSubject, recentAssessments } from "@/lib/living-map/sources";

// The hosted HQ database is in the US; keep HQ functions next to it (the merchant app stays in sin1).
export const preferredRegion = "iad1";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withOperator(async () => {
    const nodeId = new URL(request.url).searchParams.get("nodeId") || "";
    const assessments = await recentAssessments(nodeId);
    if (!assessments) return livingMapJson({ error: "Unknown node or assessments unavailable." }, 404);
    return livingMapJson({ nodeId, assessments });
  });
}

/** Derive and store one assessment from authoritative records. Writes only living_map_outcome_assessments. */
export async function POST(request: Request) {
  return withOperator(async () => {
    if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) return livingMapJson({ error: "Request not allowed" }, 403);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return livingMapJson({ error: "Unknown subject." }, 400);
    const result = await assessSubject({ subjectKind: body.subjectKind, subjectId: body.subjectId });
    if (!result.ok) return livingMapJson({ error: result.error }, result.status);
    return livingMapJson({ inserted: result.inserted, assessment: result.assessment }, result.inserted ? 201 : 200);
  });
}
