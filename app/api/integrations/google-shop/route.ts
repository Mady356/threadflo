import { NextResponse } from "next/server";
import type { GoogleChange } from "@/lib/google-shop/model";
import { googleShopOn } from "@/lib/google-shop/release";
import { AuthError } from "@/lib/server/auth";
import { captureBody } from "@/lib/server/capture-http";
import { changeGoogleShop, readGoogleShop } from "@/lib/server/google-shop";
import { catalogueBranch } from "@/lib/server/item-master-catalogue";
import { captureActor } from "@/lib/server/smart-capture";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const failed = (e: unknown) => NextResponse.json({ error: e instanceof AuthError ? e.message : "That did not work. Nothing was changed. Try again." }, { status: e instanceof AuthError ? e.status : 500, headers });
/** Owners and admins, in a branch they can open. What is shown here becomes public. */
async function access(request: Request, entity: unknown) {
  const actor = await captureActor(request);
  if (!googleShopOn(actor.businessId)) throw new AuthError("This is not available yet.", 404);
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Only an owner or admin can put the shop on Google.", 403);
  return { actor, branch: (await catalogueBranch(actor, typeof entity === "string" ? entity : "", request.method !== "GET")) as { id: string; name: string } };
}
export async function GET(request: Request) {
  try { const { actor, branch } = await access(request, new URL(request.url).searchParams.get("entity")); return NextResponse.json(await readGoogleShop(actor, branch), { headers }); } catch (e) { return failed(e); }
}
export async function POST(request: Request) {
  try {
    const body = (await captureBody(request)) as ({ entity?: unknown } & GoogleChange) | null;
    if (!body || typeof body !== "object" || typeof body.do !== "string") throw new AuthError("That is not possible here.", 400);
    const { actor, branch } = await access(request, body.entity); return NextResponse.json(await changeGoogleShop(actor, branch, body), { headers });
  } catch (e) { return failed(e); }
}
