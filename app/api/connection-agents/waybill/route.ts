import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { UUID, salesActor } from "@/lib/server/sales-workspace";
import { addWaybill, waybillPage } from "@/lib/server/connection-agents/waybills";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const checked = (entity: unknown, id: unknown) => {
  if (typeof entity !== "string" || typeof id !== "string" || !UUID.test(entity)) throw new AuthError("Not found.", 404);
  return [entity, id] as const;
};

/** The sent order a waybill number is about to be added to. Not found while "Follow parcels" is off. */
export async function GET(request: Request) {
  try {
    const actor = await salesActor(), params = new URL(request.url).searchParams;
    return NextResponse.json(await waybillPage(actor, ...checked(params.get("entity"), params.get("id"))), { headers });
  } catch (error) {
    return authErrorResponse(error);
  }
}
/** Keeps one waybill number with its order: { entity, id, waybill }. Nothing is sent to Delhivery. */
export async function POST(request: Request) {
  try {
    const actor = await salesActor(true), body = (await request.json().catch(() => null)) as { entity?: unknown; id?: unknown; waybill?: unknown } | null;
    return NextResponse.json(await addWaybill(actor, ...checked(body?.entity, body?.id), body?.waybill), { headers });
  } catch (error) {
    return authErrorResponse(error);
  }
}
