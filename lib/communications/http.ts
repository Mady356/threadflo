import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { CommsError } from "./core";
import { CommsUnavailableError } from "./db";
import { commsActor } from "./service";
import type { CommsActor } from "./types";

const NO_STORE = { "cache-control": "no-store" };

/** Same-origin browser mutations only (cookies are SameSite=Lax as well). */
function assertSameOrigin(request: Request) {
  if (request.method === "GET") return;
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
    if (!host || (origin !== `https://${host}` && origin !== `http://${host}`)) throw new CommsError("Request not allowed.", 403);
  }
}

export function commsRoute<P extends Record<string, string> = Record<string, string>>(
  handler: (actor: CommsActor, request: Request, params: P, body: Record<string, any>) => Promise<unknown>,
) {
  return async (request: Request, context: { params: Promise<P> }) => {
    try {
      assertSameOrigin(request);
      const actor = await commsActor(request);
      const body = request.method === "GET" ? {} : await request.json().catch(() => ({}));
      const result = await handler(actor, request, await context.params, body && typeof body === "object" ? body : {});
      return NextResponse.json(result ?? { ok: true }, { headers: NO_STORE });
    } catch (e) {
      if (e instanceof CommsError || e instanceof AuthError) return NextResponse.json({ error: e.message, code: (e as CommsError).code }, { status: e.status, headers: NO_STORE });
      if (e instanceof CommsUnavailableError) return NextResponse.json({ error: "Communications isn't set up on this server yet.", code: "storage_unavailable" }, { status: 503, headers: NO_STORE });
      console.error("[communications] api", (e as Error)?.message);
      return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500, headers: NO_STORE });
    }
  };
}
