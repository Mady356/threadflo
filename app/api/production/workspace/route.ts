import { NextResponse } from "next/server";
import {
  productionActor,
  productionAccess,
  productionHomePage,
  productionJobDetail,
  productionCommand,
  productionOperation,
} from "@/lib/server/production-workspace";
import { captureBody } from "@/lib/server/capture-http";
import { AuthError } from "@/lib/server/auth";
import { notePosting } from "@/lib/observability/hooks";
function captureError(error: unknown) {
  return NextResponse.json(
    {
      error:
        error instanceof AuthError
          ? error.message
          : "Production operation could not be confirmed. Check the original save status before retrying.",
    },
    {
      status: error instanceof AuthError ? error.status : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    const a = await productionActor(request),
      url = new URL(request.url),
      entity = url.searchParams.get("entity") || "";
    const access = await productionAccess(a, entity);
    const operation = url.searchParams.get("operation");
    if (operation)
      return NextResponse.json(
        await productionOperation(a, entity, operation, access),
        { headers: { "Cache-Control": "no-store" } },
      );
    const id = url.searchParams.get("id");
    const data = id
      ? await productionJobDetail(a, entity, id, access)
      : await productionHomePage(a, entity, { filter: "Active", query: "", offset: 0, limit: 20 }, access);
    return NextResponse.json(data,
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return captureError(e);
  }
}
export async function POST(request: Request) {
  let a: Awaited<ReturnType<typeof productionActor>> | null = null,
    receive: { id: string; operationId: string } | null = null;
  try {
    a = await productionActor(request);
    const body = await captureBody(request);
    if (body?.command?.action === "receive" && typeof body.command.operationId === "string")
      receive = { id: String(body.command.id), operationId: body.command.operationId };
    // Read before the command so a retry of a committed receipt is recorded as a replay.
    const prior = receive ? await productionOperation(a, body.entity, receive.operationId).catch(() => null) : null;
    const result = await productionCommand(a, body.entity, body.command);
    if (receive) await notePosting({ actor: a, name: "production.receipt_created", operationId: receive.operationId,
      entityType: "production_job", entityId: receive.id, outcome: prior?.status === "committed" ? "replay" : "first" });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (a && receive) await notePosting({ actor: a, name: "production.receipt_failed", operationId: receive.operationId,
      entityType: "production_job", entityId: receive.id, outcome: "refused",
      httpStatus: e instanceof AuthError ? e.status : 503, message: e instanceof AuthError && e.status === 403 ? "forbidden" : "refused" });
    return captureError(e);
  }
}
