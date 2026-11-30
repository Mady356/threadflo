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
  try {
    const a = await productionActor(request),
      body = await captureBody(request);
    return NextResponse.json(
      await productionCommand(a, body.entity, body.command),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return captureError(e);
  }
}
