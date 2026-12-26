import { NextResponse } from "next/server";
import { InstagramError } from "@/lib/instagram/graph";
import { instagramOn } from "@/lib/instagram/release";
import { AuthError } from "@/lib/server/auth";
import { captureActor } from "@/lib/server/smart-capture";
import type { Who } from "@/lib/server/instagram";

export const headers = { "Cache-Control": "private, no-store" };
/** Owners and admins only: these are other people's messages, and what is posted is public. */
export async function access(request: Request): Promise<Who> {
  const actor = await captureActor(request);
  if (!instagramOn(actor.businessId)) throw new AuthError("This is not available yet.", 404);
  if (!["owner", "admin"].includes(actor.role)) throw new AuthError("Only an owner or admin can use Instagram here.", 403);
  return { businessId: actor.businessId, userId: actor.userId };
}
export function failed(e: unknown) {
  const known = e instanceof AuthError || e instanceof InstagramError;
  if (!known) console.error("[instagram]", e instanceof Error ? e.name : "unknown");
  // Meta's 401 means Meta's sign-in ended, not the person's own.
  const status = !known ? 500 : e instanceof InstagramError && e.status === 401 ? 409 : e.status;
  return NextResponse.json({ error: known ? e.message : "That did not work. Try again." }, { status, headers });
}
