import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { UUID, salesActor } from "@/lib/server/sales-workspace";
import { fileFor, viewFor } from "@/lib/server/connection-agents";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" }, NAME = /^[a-z][a-z-]{0,40}$/, MOST = 2_000_000;
const ask = (request: Request) => {
  const params = new URL(request.url).searchParams, agent = params.get("agent") || "", view = params.get("view") || "", entity = params.get("entity");
  if (!NAME.test(agent) || !NAME.test(view) || (entity !== null && !UUID.test(entity))) throw new AuthError("Not found.", 404);
  return { params, agent, view, entity };
};

/** One of an agent's own pages. Reading only. */
export async function GET(request: Request) {
  try {
    const actor = await salesActor(), { params, agent, view, entity } = ask(request), found = await viewFor(actor, agent, view, params, entity);
    if (!found) throw new AuthError("Not found.", 404);
    return NextResponse.json(found, { headers });
  } catch (error) {
    return authErrorResponse(error);
  }
}

/** A file the shop chose on that page: { name, text }. It is read and answered with the page to show. Nothing is sent to a provider. */
export async function POST(request: Request) {
  try {
    const actor = await salesActor(true), { agent, view, entity } = ask(request);
    if (Number(request.headers.get("content-length") || 0) > MOST) throw new AuthError("This file is too large to read.", 413);
    const body = (await request.json().catch(() => null)) as { name?: unknown; text?: unknown } | null;
    if (typeof body?.name !== "string" || typeof body.text !== "string" || !body.text || body.text.length > MOST) throw new AuthError("This file could not be read.", 400);
    const found = await fileFor(actor, agent, view, { name: body.name.slice(0, 200), text: body.text }, entity);
    if (!found) throw new AuthError("Not found.", 404);
    return NextResponse.json(found, { headers });
  } catch (error) {
    return authErrorResponse(error);
  }
}
