import { NextResponse } from "next/server";
import { requireResearcher, devIdentityAllowed } from "@/lib/research/access";
import { ResearchError } from "@/lib/research/contract";
import { assertUuid } from "@/lib/research/service";
import { awaitOperation } from "@/lib/research/connections";
import { prepareLogisticsReport, ingestLogisticsInterpretation, connectLogisticsReport, type LogisticsReportSpec } from "@/lib/research/logistics-report-ingestion";
import { LogisticsReportError } from "@/lib/research/adapters/logistics-reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) throw new ResearchError("Cross-origin request refused", "bad_origin", 403);
    const { db, actor } = await requireResearcher();
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new ResearchError("Report file required", "invalid_report", 422);
      if (file.size > 25 * 1024 * 1024) throw new ResearchError("Report too large", "too_large", 413);
      return NextResponse.json(await prepareLogisticsReport(db, actor, { tenantId: assertUuid(form.get("tenant"), "tenant"), filename: file.name, bytes: Buffer.from(await file.arrayBuffer()) }), { headers });
    }
    const body = await request.json();
    if (!body.spec || typeof body.spec !== "object") throw new ResearchError("Report specification required", "invalid_report", 422);
    const spec: LogisticsReportSpec = { ...body.spec, tenantId: assertUuid(body.spec.tenantId, "tenant"), documentId: assertUuid(body.spec.documentId, "document") };
    if (body.op === "interpret") return NextResponse.json(await ingestLogisticsInterpretation(db, actor, spec), { headers });
    if (body.op === "connect_partition") {
      if (body.synthetic === true && !devIdentityAllowed()) throw new ResearchError("Synthetic report enrollment is local development only", "fixture_only", 403);
      const queued = await connectLogisticsReport(db, actor, { spec, partitionIndex: body.partitionIndex, apiToken: String(body.apiToken ?? ""), writeAccessExceptionReference: String(body.writeAccessExceptionReference ?? ""), synthetic: body.synthetic === true });
      const result = await awaitOperation(db, actor, queued.operation);
      return NextResponse.json(result ?? queued, { status: result === null ? 202 : 200, headers });
    }
    throw new ResearchError("Unknown logistics report operation", "invalid_report", 422);
  } catch (error) {
    if (error instanceof ResearchError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status, headers });
    if (error instanceof LogisticsReportError) return NextResponse.json({ error: error.message, code: error.code }, { status: 422, headers });
    return NextResponse.json({ error: "Report interpretation failed", code: "invalid_report" }, { status: 422, headers });
  }
}
