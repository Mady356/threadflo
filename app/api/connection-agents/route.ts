import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { salesActor } from "@/lib/server/sales-workspace";
import { CONNECTIONS, type Connection } from "@/lib/connection-agents/registry";
import { listFor, pageFor } from "@/lib/server/connection-agents";
import { SwitchError, manages, setAgent } from "@/lib/server/connection-agents/state";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: unknown) => error instanceof SwitchError ? NextResponse.json({ error: error.message }, { status: error.status, headers }) : authErrorResponse(error);

/** One connection's list (?connection=), or one agent's own page (?key=). Owner or admin only. Reads what is stored; calls no provider. */
export async function GET(request: Request) {
  try {
    const actor = await salesActor(), params = new URL(request.url).searchParams, connection = params.get("connection"), key = params.get("key");
    if (!manages(actor)) throw new AuthError("Only an owner or admin can see this.", 403);
    if (key !== null) {
      const page = await pageFor(actor, key);
      if (!page) throw new AuthError("Not found.", 404);
      return NextResponse.json(page, { headers });
    }
    if (!CONNECTIONS.includes(connection as Connection)) throw new AuthError("Not found.", 404);
    return NextResponse.json({ agents: await listFor(actor, connection as Connection) }, { headers });
  } catch (error) {
    return fail(error);
  }
}

/** Switches one agent on or off, or changes its numbers. Nothing is asked of a provider here. */
export async function POST(request: Request) {
  try {
    const actor = await salesActor(true), body = (await request.json().catch(() => null)) as { key?: unknown; on?: unknown; settings?: unknown } | null;
    return NextResponse.json(await setAgent(actor, { key: body?.key, on: body?.on, settings: body?.settings }), { headers });
  } catch (error) {
    return fail(error);
  }
}
