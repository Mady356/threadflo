import { NextResponse } from "next/server";
import type { PicksChange } from "@/lib/picks/model";
import { picksOn } from "@/lib/picks/release";
import { AuthError } from "@/lib/server/auth";
import { captureBody } from "@/lib/server/capture-http";
import { listPicks, offerPicks, readPicks, sendPicks, setPicksShop, stopPicks } from "@/lib/server/picks";
import { salesDatabase } from "@/lib/server/sales-database";
import { allowedEntities, salesActor, UUID } from "@/lib/server/sales-workspace";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failed = (e: unknown) => NextResponse.json({ error: e instanceof AuthError ? e.message : "That did not work. Try again." }, { status: e instanceof AuthError ? e.status : 500, headers });
/** People who sell, in a branch they can open. */
async function access(entity: unknown, write: boolean) {
  const actor = await salesActor(write); if (!picksOn(actor.businessId)) throw new AuthError("This is not available yet.", 404);
  if (typeof entity !== "string" || !UUID.test(entity) || !(await allowedEntities(actor)).includes(entity)) throw new AuthError("Store not authorised.", 403);
  const { data, error } = await salesDatabase().from("company_entities").select("id,name").eq("id", entity).maybeSingle(); if (error || !data) throw new AuthError("Threadflo could not open this store. Try again.", 503);
  return { actor, branch: { id: entity, name: String(data.name || "Shop") } };
}
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams, { actor, branch } = await access(params.get("entity"), false), id = params.get("id"), items = params.get("items");
    if (id !== null) return NextResponse.json(await readPicks(actor, branch, id), { headers });
    if (items !== null) return NextResponse.json(await offerPicks(actor, branch, params.get("location") || "", items.split(",").filter(Boolean)), { headers });
    return NextResponse.json({ picks: await listPicks(actor, branch) }, { headers });
  } catch (e) { return failed(e); }
}
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const body = (await captureBody(request)) as ({ entity?: unknown } & PicksChange) | null; if (!body || typeof body !== "object") throw new AuthError("That is not possible here.", 400);
    const { actor, branch } = await access(body.entity, true);
    if (body.do === "send") return NextResponse.json(await sendPicks(actor, branch, body), { headers });
    if (body.do === "shop") return NextResponse.json({ shop: await setPicksShop(actor, branch, body.shop) }, { headers });
    if (body.do === "stop") { await stopPicks(actor, branch, String(body.id)); return NextResponse.json({ stopped: true }, { headers }); }
    throw new AuthError("That is not possible here.", 400);
  } catch (e) { return failed(e); }
}
