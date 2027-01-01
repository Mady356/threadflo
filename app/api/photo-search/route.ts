import { NextResponse } from "next/server";
import { mayCheckPieces, type PhotoSearchChange } from "@/lib/photo-search/model";
import { photoSearchOn } from "@/lib/photo-search/release";
import { AuthError } from "@/lib/server/auth";
import { askedLately, checkPiece, findFromPhoto, likePiece, preparePhotos, saidAsk } from "@/lib/server/photo-search";
import { salesDatabase } from "@/lib/server/sales-database";
import { allowedEntities, salesActor, UUID } from "@/lib/server/sales-workspace";
import { boundedBody, VisionError } from "@/lib/server/vision-storage";

/** Find from a photo (docs/integrations/photo-search.md). Off, and not found, unless the business is named in THREADFLO_PHOTO_SEARCH. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failed = (e: unknown) => NextResponse.json({ error: e instanceof AuthError || e instanceof VisionError ? e.message : "That did not work. Try again." }, { status: e instanceof AuthError || e instanceof VisionError ? e.status : 500, headers });
/** People who sell, in a branch they can open. The owner's check and what customers asked for are for the people who run the shop. */
async function access(entity: unknown, write: boolean) {
  const actor = await salesActor(write); if (!photoSearchOn(actor.businessId)) throw new AuthError("This is not available yet.", 404);
  if (typeof entity !== "string" || !UUID.test(entity) || !(await allowedEntities(actor)).includes(entity)) throw new AuthError("Store not authorised.", 403);
  const { data, error } = await salesDatabase().from("company_entities").select("id,name").eq("id", entity).maybeSingle(); if (error || !data) throw new AuthError("Threadflo could not open this store. Try again.", 503);
  return { actor, branch: { id: entity, name: String(data.name || "Shop") }, runs: mayCheckPieces(actor.role) };
}
const forOwners = () => new AuthError("Ask an owner or manager to do this.", 403);

export async function GET(request: Request) {
  try {
    const { actor, branch, runs } = await access(new URL(request.url).searchParams.get("entity"), false); if (!runs) throw forOwners();
    return NextResponse.json(await askedLately(actor, branch), { headers });
  } catch (e) { return failed(e); }
}
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const body = (await (await boundedBody(request, 2_000_000)).json().catch(() => null)) as ({ entity?: unknown } & PhotoSearchChange) | null; if (!body || typeof body !== "object") throw new AuthError("That is not possible here.", 400);
    const { actor, branch, runs } = await access(body.entity, true);
    if (body.do === "find") return NextResponse.json(await findFromPhoto(actor, branch, body), { headers });
    if (body.do === "like") return NextResponse.json(await likePiece(actor, branch, body), { headers });
    if (body.do === "said") { await saidAsk(actor, branch, body); return NextResponse.json({ saved: true }, { headers }); }
    if (body.do === "prepare") return NextResponse.json(await preparePhotos(actor, branch, body.from), { headers });
    if (body.do === "check") { if (!runs) throw forOwners(); return NextResponse.json(await checkPiece(actor, branch, body), { headers }); }
    throw new AuthError("That is not possible here.", 400);
  } catch (e) { return failed(e); }
}
