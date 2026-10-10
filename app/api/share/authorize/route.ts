import { NextResponse } from "next/server";
import { AuthError } from "@/lib/server/auth";
import { auditShare, authorizeShare, shareActor } from "@/lib/server/share/access";
import { SHARE_INTENTS, SHARE_SOURCES } from "@/lib/share/policy";
import type { ShareIntent, ShareSourceType } from "@/lib/share/types";

export const dynamic = "force-dynamic";

/**
 * Checks (and audits) an export before the client prepares or hands it off.
 * phase=prepared: the user is about to export; phase=handoff: what the share
 * sheet reported. Files are served by their own authorised routes.
 */
export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) throw new AuthError("Request not allowed.", 403);
    const body = await request.json().catch(() => ({}));
    const source = String(body.sourceType) as ShareSourceType;
    const intent = String(body.intent) as ShareIntent;
    if (!SHARE_SOURCES.includes(source) || !SHARE_INTENTS.includes(intent)) throw new AuthError("Unknown share.", 400);
    const actor = await shareActor(request);
    const sourceId = String(body.sourceId || "").slice(0, 80);
    const check = await authorizeShare(actor, source, sourceId, intent);
    const phase = body.phase === "handoff" ? "handoff" : body.phase === "failed" ? "failed" : "prepared";
    await auditShare(actor, { source, sourceId, intent, format: String(body.format || "file").slice(0, 20), files: Math.max(0, Math.min(50, Number(body.files) || 0)), phase, outcome: body.outcome ? String(body.outcome).slice(0, 40) : undefined });
    return NextResponse.json({ ok: true, verified: check.verified }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const status = e instanceof AuthError ? e.status : 500;
    return NextResponse.json({ error: e instanceof AuthError ? e.message : "Sharing is unavailable right now." }, { status, headers: { "cache-control": "no-store" } });
  }
}
