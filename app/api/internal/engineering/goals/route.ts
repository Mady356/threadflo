import { NextRequest, NextResponse } from "next/server";
import { engineeringGoalId, requireEngineeringFounder, withGoalStore } from "@/lib/observability/engineering-goals";
import { publicProfiles } from "@/scripts/engineering-control-plane/phase2/profiles.mjs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const response = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: noStore });
const errors: Record<string, number> = {
  invalid_command: 400, invalid_goal: 400, stale_goal: 409, invalid_transition: 409, idempotency_conflict: 409,
  unknown_goal: 404, artifact_unavailable: 409, artifact_integrity_failed: 409,
};
const handleError = (error: unknown) => {
  const code = error instanceof Error && Object.hasOwn(errors, error.message) ? error.message : "workspace_unavailable";
  return response({ error: code }, errors[code] ?? 503);
};

async function readCommand(req: NextRequest) {
  const reader = req.body?.getReader();
  if (!reader) throw new Error("invalid_command");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 8192) { await reader.cancel(); throw new Error("invalid_command"); }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch { throw new Error("invalid_command"); }
  finally { reader.releaseLock(); }
}

export async function GET(req: NextRequest) {
  if (!await requireEngineeringFounder()) return response({ error: "not_found" }, 404);
  const id = req.nextUrl.searchParams.get("id");
  if (id !== null && !engineeringGoalId.test(id)) return response({ error: "invalid_command" }, 400);
  try {
    if (req.nextUrl.searchParams.has("artifact")) {
      if (!id) return response({ error: "invalid_command" }, 400);
      const artifact = withGoalStore(store => store.artifact(id));
      if (req.nextUrl.searchParams.get("artifact") === "download") {
        return new NextResponse(artifact.patch, { headers: { ...noStore,
          "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="engineering-${id}.patch"`,
          "X-Artifact-SHA256": artifact.sha256 } });
      }
      return response(artifact);
    }
    return response({ ...withGoalStore(store => store.overview(id)), profiles: publicProfiles() });
  } catch (error) { return handleError(error); }
}

export async function POST(req: NextRequest) {
  const founder = await requireEngineeringFounder();
  if (!founder) return response({ error: "not_found" }, 404);
  if (req.headers.get("origin") !== founder.origin || !req.headers.get("content-type")?.startsWith("application/json")) {
    return response({ error: "origin_denied" }, 403);
  }
  try {
    const data = await readCommand(req);
    return response(withGoalStore(store => {
      const id = store.command(founder.id, data);
      return store.view(id);
    }));
  } catch (error) { return handleError(error); }
}
