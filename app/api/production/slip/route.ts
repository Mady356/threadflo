import { NextResponse } from "next/server";
import { productionActor } from "@/lib/server/production-workspace";
import { readProductionSlip, savedSlipRead } from "@/lib/server/production-slip";
import { boundedBody } from "@/lib/server/vision-storage";
import { AuthError } from "@/lib/server/auth";
export const runtime = "nodejs";
export const maxDuration = 120;
const failure = (e: unknown) => NextResponse.json({ error: e instanceof AuthError ? e.message : "Slip service unavailable; your source is unchanged." }, { status: e instanceof AuthError ? e.status : 503 });
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams;
    return NextResponse.json(await savedSlipRead(await productionActor(request), q.get("entity") || "", q.get("job") || "", q.get("asset") || ""), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) { return failure(e); }
}
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin) throw new AuthError("Request not allowed", 403);
    const actor = await productionActor(request);
    const body = await (await boundedBody(request, 4096)).json();
    if (body.consent !== true) throw new AuthError("Tap Read slip to send this selected document to OpenAI", 400);
    return NextResponse.json(await readProductionSlip(actor, String(body.entity || ""), String(body.job || ""), String(body.asset || ""), body.retry === true), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) { return failure(e); }
}
