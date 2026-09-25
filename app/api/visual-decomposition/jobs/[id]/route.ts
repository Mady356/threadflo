import { NextResponse } from "next/server";
import { canReadJob } from "@/lib/server/visual-access";
import { visualJob } from "@/lib/server/visual-decomposition-jobs";
import { requireBusiness } from "@/lib/server/visual-request";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await visualJob(id);
  if (!job?.businessId) return NextResponse.json({ error: "Job not found" }, { status: 404 });
  const access = await requireBusiness();
  if (!canReadJob(access.businessId, job.businessId)) return NextResponse.json({ error: "Job not found" }, { status: 404 });
  return NextResponse.json(job, { headers: { "Cache-Control": "no-store" } });
}
