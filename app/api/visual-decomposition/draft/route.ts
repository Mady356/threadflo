import { NextResponse } from "next/server";
import { deleteDraft, readDraft, saveDraft } from "@/lib/server/visual-store";
import { withBusinessCookie } from "@/lib/server/visual-request";
import { draftAccess, draftStorageError } from "@/lib/server/voucher-drafts";
import { AuthError } from "@/lib/server/auth";
import { savedPurchaseFor, seesBuyingPrices } from "@/lib/buying-prices";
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
      const tombstone=await access.db.from('purchase_draft_discards').select('draft_id').eq('business_id',access.businessId).eq('user_id',access.userId).eq('draft_key',access.key).maybeSingle();
      if(tombstone.error)throw draftStorageError(tombstone.error);
      if(tombstone.data)return NextResponse.json({discarded:true,doc:null},{headers});
      const { data, error } = await access.db.from("voucher_drafts").select("saved_at,document")
        .eq("business_id", access.businessId).eq("user_id", access.userId).eq("draft_key", access.key).maybeSingle();
      if (error) throw draftStorageError(error);
      // Staff typed the amounts in; once the purchase is saved they are the owner's, in this copy too.
      let doc = data?.document;
      if (doc?.form === "pe" && access.actor && !seesBuyingPrices(access.actor.role)) {
        const posted = await access.db.from("purchase_invoice_receipts").select("draft_id").eq("business_id", access.businessId).eq("draft_id", String(doc.h?.purchase_draft_id || doc.id)).eq("stage", "posted").maybeSingle();
        if (posted.error) throw draftStorageError(posted.error);
        if (posted.data) doc = savedPurchaseFor(access.actor.role, doc);
      }
      return NextResponse.json(data ? { key: access.key, savedAt: Number(data.saved_at), doc } : { doc: null }, { headers });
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
      if (error) {if(error.message.includes('private_draft'))throw new AuthError('Draft not found in this account.',404);if(error.message.includes('purchase_draft_discarded'))throw new AuthError('This purchase draft was discarded. It cannot be saved again.',410);if(error.message.includes('purchase_line_removed'))throw new AuthError('An item was removed in another saved revision. Reload this draft before continuing.',409);throw draftStorageError(error);}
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
      const current=await access.db.from('voucher_drafts').select('document').eq('business_id',access.businessId).eq('user_id',access.userId).eq('draft_key',access.key).maybeSingle();
      if(current.error)throw draftStorageError(current.error);
      // Completed purchase cleanup only removes the browser copy. Preserve the
      // source row for late attachment; deliberate discard uses its own RPC.
      if(current.data?.document?.form==='pe')return NextResponse.json({ok:true,retained:true},{headers});
      const { error } = await access.db.from("voucher_drafts").delete()
        .eq("business_id", access.businessId).eq("user_id", access.userId).eq("draft_key", access.key);
      if (error) throw draftStorageError(error);
    } else await deleteDraft(access.businessId, access.key);
    return NextResponse.json({ ok: true }, { headers });
  } catch (error) { return failure(error); }
}
