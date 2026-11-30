import { NextResponse } from "next/server";
import { getOCRProviderStatus, readMonthlyOCRUsage } from "@/lib/server/ocr-service";
import { isActor, operationalActor } from "@/lib/server/operational/route-guard";

export async function GET() {
  const actor = await operationalActor();
  if (!isActor(actor)) return actor;
  const status = getOCRProviderStatus();
  const monthly_usage_count = await readMonthlyOCRUsage(actor.businessGroupId);
  return NextResponse.json({ ...status, monthly_usage_count });
}
