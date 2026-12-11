import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { intelligenceActor, uuid } from "@/lib/server/intelligence-workspace";
import { boundedBody } from "@/lib/server/vision-storage";
import { investigateStorefront, reviewStorefront, storefrontChoices, storefrontDetail, verifyStorefront } from "@/lib/server/storefront";
export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
const fail = (error: unknown) => error instanceof AuthError ? json({ error: error.message }, error.status)
  : json({ error: "The local storefront investigation is unavailable. Check the local fixture setup and retry." }, 503);
export async function GET(request: Request) {
  try {
    const actor = await intelligenceActor(), q = new URL(request.url).searchParams, entity = uuid(q.get("entity"));
    return json(q.get("id") ? await storefrontDetail(actor, entity, uuid(q.get("id"))) : await storefrontChoices(actor, entity));
  } catch (error) { return fail(error); }
}
export async function POST(request: Request) {
  try {
    if ((request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) || request.headers.get("sec-fetch-site") === "cross-site")
      throw new AuthError("Request not allowed.", 403);
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AuthError("A JSON request is required.", 415);
    const actor = await intelligenceActor();
    const body = await (await boundedBody(request, 12000)).json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AuthError("Invalid request.", 400);
    const entity = uuid(body.entity);
    if (body.action === "investigate") return json(await investigateStorefront(actor, entity, { ...body, requestId: uuid(body.requestId) }));
    if (body.action === "verify") return json(await verifyStorefront(actor, entity, uuid(body.id)));
    if (body.action === "review") return json(await reviewStorefront(actor, entity, { ...body, id: uuid(body.id), requestId: uuid(body.requestId) }));
    throw new AuthError("Choose a storefront investigation or review action.", 400);
  } catch (error) { return fail(error); }
}
