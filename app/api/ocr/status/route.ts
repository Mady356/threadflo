import { NextResponse } from "next/server";
import { getOCRProviderStatus, readMonthlyOCRUsage } from "@/lib/server/ocr-service";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const businessGroupId = url.searchParams.get("businessGroupId");
  const status = getOCRProviderStatus();
  const monthly_usage_count = await readMonthlyOCRUsage(businessGroupId);
  return NextResponse.json({ ...status, monthly_usage_count });
}
