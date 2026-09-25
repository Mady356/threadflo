import { NextResponse } from "next/server";
import { visualJob } from "@/lib/server/visual-decomposition-jobs";
export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, job = visualJob(id);
  return job ? NextResponse.json(job, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "Job not found" }, { status: 404 });
}
