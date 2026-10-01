import { NextResponse } from "next/server";
import { instrumentRoute } from "@/lib/server/performance";
import { AuthError } from "@/lib/server/auth";
import { productionAccess, productionActor, productionJobDetail } from "@/lib/server/production-workspace";

async function handleGET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await productionActor(request);
    const entity = new URL(request.url).searchParams.get("entity") || "";
    const access = await productionAccess(actor, entity);
    const { id } = await context.params;
    return NextResponse.json(await productionJobDetail(actor, entity, id, access), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof AuthError ? error.message : "Production job is unavailable" },
      { status: error instanceof AuthError ? error.status : 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export const GET = instrumentRoute("production-job-detail", handleGET);
