import { NextResponse } from "next/server";
import { InstagramError } from "@/lib/instagram/graph";
import { instagramMakeOn, instagramOn } from "@/lib/instagram/release";
import { AuthError } from "@/lib/server/auth";
import { captureActor } from "@/lib/server/smart-capture";
import type { OperationalActor } from "@/lib/server/operational/authz";

export const headers = { "Cache-Control": "private, no-store" };
/**
 * Owners and admins only: what is posted is public, and a connected account holds other people's messages.
 * "make" lets a shop in that only makes posts to share itself; the sign-in with Meta asks for "connect".
 */
export async function access(request: Request, to: "make" | "connect" = "make"): Promise<OperationalActor> {
  const actor = await captureActor(request);
  if (!(to === "connect" ? instagramOn : instagramMakeOn)(actor.businessId)) throw new AuthError("This is not available yet.", 404);
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Only an owner or admin can use Instagram here.", 403);
  return actor;
}
export function failed(e: unknown) {
  const known = e instanceof AuthError || e instanceof InstagramError;
  if (!known) console.error("[instagram]", e instanceof Error ? e.name : "unknown");
  // Meta's 401 means Meta's sign-in ended, not the person's own.
  const status = !known ? 500 : e instanceof InstagramError && e.status === 401 ? 409 : e.status;
  return NextResponse.json({ error: known ? e.message : "That did not work. Try again." }, { status, headers });
}
