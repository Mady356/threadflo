import { NextResponse } from "next/server";
import { deleteDraft, readDraft, saveDraft } from "@/lib/server/visual-store";
import { withBusinessCookie } from "@/lib/server/visual-request";
import { draftAccess, draftStorageError } from "@/lib/server/voucher-drafts";
import { AuthError } from "@/lib/server/auth";
import { parseDraft } from "@/lib/threadflo/durable-visual";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };
function failure(error: unknown) {
  return NextResponse.json({ error: error instanceof AuthError ? error.message : "Draft service unavailable. Your on-device draft is retained." }, { status: error instanceof AuthError ? error.status : 503, headers });
}

export async function GET(request: Request) {
  try {
    const access = await draftAccess(new URL(request.url).searchParams.get("key"));
    if (access.db) {
      const { data, error } = await access.db.from("voucher_drafts").select("saved_at,document")
        .eq("business_id", access.businessId).eq("user_id", access.userId).eq("draft_key", access.key).maybeSingle();
      if (error) throw draftStorageError(error);
      return NextResponse.json(data ? { key: access.key, savedAt: Number(data.saved_at), doc: data.document } : { doc: null }, { headers });
    }
    const saved = await readDraft(access.businessId, access.key);
    return NextResponse.json(saved && saved.key === access.key ? saved : { doc: null }, { headers });
  } catch (error) { return failure(error); }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const access = await draftAccess(body?.key, body?.businessId);
    const payload = parseDraft(JSON.stringify(body));
    if (!payload || !Number.isSafeInteger(payload.savedAt) || payload.savedAt <= 0) throw new AuthError("Invalid draft data. Keep this screen open and retry.", 400);
    if (access.db) {
      const { data, error } = await access.db.rpc("save_voucher_draft", {
        p_business_id: access.businessId, p_user_id: access.userId, p_key: access.key,
        p_saved_at: payload.savedAt, p_document: payload.doc,
      });
      if (error) throw draftStorageError(error);
      if (!data) throw new AuthError("A newer cloud draft exists. Your changes are kept on this device; review the other tab before retrying.", 409);
    } else {
      const existing = await readDraft(access.businessId, access.key);
      if (existing && existing.savedAt > payload.savedAt) throw new AuthError("A newer draft exists. Your local changes are retained.", 409);
      await saveDraft(access.businessId, access.key, payload.savedAt, payload.doc);
    }
    return withBusinessCookie(NextResponse.json({ stored: access.db ? "cloud" : "development-server" }, { headers }), access.businessId, access.stamp);
  } catch (error) { return failure(error); }
}

export async function DELETE(request: Request) {
  try {
    const access = await draftAccess(new URL(request.url).searchParams.get("key"));
    if (access.db) {
      const { error } = await access.db.from("voucher_drafts").delete()
        .eq("business_id", access.businessId).eq("user_id", access.userId).eq("draft_key", access.key);
      if (error) throw draftStorageError(error);
    } else await deleteDraft(access.businessId, access.key);
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) { return failure(error); }
}
