import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { addPhoto, world } from "@/lib/server/instagram";
import { access, failed, headers } from "@/lib/server/instagram-http";
import { boundedBody } from "@/lib/server/vision-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
/** One photo for a post, already made smaller by the phone. */
export async function POST(request: Request) {
  try {
    const who = await access(request), id = new URL(request.url).searchParams.get("post") || undefined;
    if (id && !/^[0-9a-f-]{36}$/i.test(id)) throw new AuthError("That is not possible here.", 400);
    const bytes = Buffer.from(await (await boundedBody(request, 4_400_000)).arrayBuffer());
    return NextResponse.json(await addPhoto(world(), who, bytes, id), { headers });
  } catch (e) { return failed(e); }
}
