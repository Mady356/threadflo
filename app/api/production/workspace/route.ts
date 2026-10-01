import { NextResponse } from "next/server";
import {
  productionActor,
  productionScope,
  productionData,
  productionRows,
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
    await productionScope(a, entity);
    const operation = url.searchParams.get("operation");
    if (operation)
      return NextResponse.json(
        await productionOperation(a, entity, operation),
        { headers: { "Cache-Control": "no-store" } },
      );
    const data = await productionData(a, entity),
      id = url.searchParams.get("id");
    if (id && !data.jobs.some((j) => j.id === id))
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    return NextResponse.json(
      {
        ...data,
        events: id
          ? (
              await productionRows("production_job_events", {
                production_job_id: id,
              })
            ).sort(
              (a, b) =>
                new Date(a.created_at).getTime() -
                new Date(b.created_at).getTime(),
            )
          : [],
        issues: id
          ? await productionRows("job_issue_slips", { job_id: id })
          : [],
        receipts: id
          ? await productionRows("job_receive_records", { job_id: id })
          : [],
      },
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
