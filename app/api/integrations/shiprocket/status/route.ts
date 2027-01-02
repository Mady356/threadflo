import { NextResponse } from "next/server";
import { status } from "@/lib/integrations/providers/shiprocket";
import { readingOf } from "@/lib/server/connection-agents/courier-news";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const { businessId, userId } = await owner();
    const found = await status(businessId, userId), reading = found.configured ? await readingOf(businessId, Boolean(found.connection)) : undefined;
    return NextResponse.json(reading ? { ...found, reading } : found);
  } catch (error) {
    return jsonError(error);
  }
}
