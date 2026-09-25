import { NextResponse } from "next/server";
import { deleteDraft, readDraft, saveDraft } from "@/lib/server/visual-store";
import { requireBusiness, withBusinessCookie } from "@/lib/server/visual-request";

export const runtime = "nodejs";

function draftKey(value: unknown) {
  return typeof value === "string" && value.startsWith("threadflo:draft:") && value.length < 240 ? value : null;
}

export async function GET(request: Request) {
  const access = await requireBusiness();
  if (!access.businessId) return NextResponse.json({ doc: null }, { headers: { "Cache-Control": "no-store" } });
  const key = draftKey(new URL(request.url).searchParams.get("key"));
  if (!key) return NextResponse.json({ doc: null });
  const saved = await readDraft(access.businessId, key);
  return NextResponse.json(saved && saved.key === key ? saved : { doc: null }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  const body = await request.json().catch(() => null) as { key?: string; savedAt?: number; doc?: unknown; businessId?: string } | null;
  const access = await requireBusiness(body?.businessId || null);
  if (!access.businessId) return NextResponse.json({ error: "Draft was kept on this device." }, { status: access.error || 401 });
  const key = draftKey(body?.key);
  if (!key || !body?.doc || typeof body.doc !== "object") return NextResponse.json({ error: "Draft is incomplete." }, { status: 400 });
  await saveDraft(access.businessId, key, Number(body.savedAt) || Date.now(), body.doc);
  return withBusinessCookie(NextResponse.json({ stored: "server" }, { headers: { "Cache-Control": "no-store" } }), access.businessId, access.stamp);
}

export async function DELETE(request: Request) {
  const access = await requireBusiness();
  if (!access.businessId) return NextResponse.json({ ok: true });
  const key = draftKey(new URL(request.url).searchParams.get("key"));
  if (key) await deleteDraft(access.businessId, key);
  return NextResponse.json({ ok: true });
}
