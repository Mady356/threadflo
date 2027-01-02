import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { UUID, salesActor } from "@/lib/server/sales-workspace";
import { SLOTS, type Slot } from "@/lib/connection-agents/registry";
import { linesFor } from "@/lib/server/connection-agents";

export const dynamic = "force-dynamic";
/** The lines the switched-on agents add to one screen. Reading only, and only what was already stored. */
export async function GET(request: Request) {
  try {
    const actor = await salesActor(), params = new URL(request.url).searchParams, slot = params.get("slot") || "", entity = params.get("entity") || "";
    if (!SLOTS.includes(slot as Slot) || !UUID.test(entity)) throw new AuthError("Not found.", 404);
    return NextResponse.json({ lines: await linesFor(actor, slot as Slot, entity, params) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return authErrorResponse(error);
  }
}
