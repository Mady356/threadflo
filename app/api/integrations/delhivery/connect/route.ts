import { NextResponse } from "next/server";
import { connect } from "@/lib/integrations/providers/delhivery";
import { jsonError, owner } from "@/lib/integrations/providers/route-helpers";

/** Checks the pasted token with one tracking read, then stores it encrypted. The token is never returned or logged. */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await owner();
    const body = (await request.json().catch(() => ({}))) as { token?: unknown; waybill?: unknown } | null;
    return NextResponse.json(await connect({ token: body?.token, waybill: body?.waybill, businessId, userId }));
  } catch (error) {
    return jsonError(error);
  }
}
