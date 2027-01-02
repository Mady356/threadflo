import { NextResponse } from "next/server";
import { connectDelhivery } from "@/lib/server/connection-agents/readers/delhivery";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** Where the shop follows its parcels, up to 10 tracking reads are made. */
export const maxDuration = 120;
/** Checks the pasted token with one tracking read, then stores it encrypted. The token is never returned or logged. */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await owner();
    const body = (await request.json().catch(() => ({}))) as { token?: unknown; waybill?: unknown } | null;
    return NextResponse.json(await connectDelhivery({ token: body?.token, waybill: body?.waybill, businessId, userId }));
  } catch (error) {
    return jsonError(error);
  }
}
