import {purchasePostFailure} from '@/lib/threadflo/purchase-post-errors';
import {hashPayload} from '@/lib/server/operational/authz';
import {purchaseIntent} from '@/lib/threadflo/retail-workflow';
import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { boundedBody } from "@/lib/server/vision-storage";
import {
  calculate,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import { purchaseEntryErrors } from "@/lib/threadflo/purchase-entry";
import { deriveAccountingSnapshot } from "@/lib/server/operational/accounting-source";
import { AccountingService } from "@/lib/integrations/accounting";
import {assertDurableInvoiceSource} from '@/lib/server/invoice-source-guard';
import {purchaseDraftAccess} from '@/lib/server/purchase-record-access';
import {draftPeople} from '@/lib/server/purchase-to-check';
import {purchaseDuplicates} from '@/lib/server/purchase-duplicates';
import {resolvePurchaseColours} from '@/lib/server/purchase-colour-identity';
import {partitionErrors,receiptPartitions} from '@/lib/threadflo/receipt-partitions';
import {notePosting} from '@/lib/observability/hooks';

export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed", 403);
    const actor = await requireOperationalActor({ write: true });
    if (!["owner", "admin", "manager"].includes(actor.role))
      throw new AuthError(
        "An owner or manager must post this purchase. Your draft can still be saved.",
        403,
      );
    const { document } = (await (
      await boundedBody(request, 1024 * 1024)
    ).json()) as { document: VoucherDocument };
    if (
      !document ||
      document.form !== "pe" ||
      !document.h ||
      !Array.isArray(document.lines) ||
      document.lines.length > 150
    )
      throw new AuthError("Invalid purchase", 400);
    const db = createSupabaseAdminClient();
    if(Number(document.h.purchase_receiving_version)===1){
      const capability=await db.rpc('purchase_receiving_completion_version');
      if(capability.error||capability.data!==1)throw new AuthError('The reviewed receiving database update is not installed. Your draft and photos are retained.',503);
    }
    const draftId = String(document.h.purchase_draft_id || document.id);
    const receipt = await purchaseDraftAccess(db, actor, draftId, String(document.h.company_entity_id || ''));
    if (Number(document.h.item_identity_version) === 3) {
      const partitionProblems=document.lines.flatMap(partitionErrors);
      if(partitionProblems.length)throw new AuthError(partitionProblems.join(' '),400);
      if(document.lines.some(line=>line.receivingLocation||receiptPartitions(line).length)){
        const capability=await createSupabaseAdminClient().rpc('purchase_receipt_layout_version');
        if(capability.error||capability.data!==1)throw new AuthError('Apply migration 084 before recording colour or location groups. Your draft is retained.',503);
      }
      document.h.retailRequestHash=hashPayload(purchaseIntent(document));
      await resolvePurchaseColours(actor,document);
    }
    if (Number(document.h.item_identity_version) === 2) {
      // A replay must return its committed identity even if photo analysis has since completed.
      if (receipt?.stage !== 'posted') await resolvePurchaseColours(actor,document);
      // SQL rechecks branch grants and returns the original receipt for posted replays.
      else Object.assign(document,receipt.document);
    }
    const errors = purchaseEntryErrors(document);
    await assertDurableInvoiceSource(actor,{draftId,ingestionId:document.h.invoice_ingestion?String(document.h.invoice_ingestion):undefined},receipt);
    if (errors.length) throw new AuthError(errors.join(" "), 400);
    // Only durable, authorised application assets may become shared item evidence.
    const evidence = document.lines.flatMap(line=>[line.photo,...receiptPartitions(line).map(partition=>partition.photo)].filter(Boolean).map(photo=>({line,photo})));
    const photoIds = evidence.map(({photo}) => {
      const id = String(photo).match(
        /^\/api\/capture\/assets\/([0-9a-f-]{36})$/i,
      )?.[1];
      if (!id)
        throw new AuthError(
          "Retake item photos in this purchase before sharing.",
          400,
        );
      return id;
    });
    const ids=photoIds.filter((id):id is string=>Boolean(id));
    const { data: assets, error: assetError } = ids.length ? await db
      .from("capture_assets")
      .select("id,business_id,entity_id,target_id,target_type,line_id,status,user_id")
      .in("id", Array.from(new Set(ids)))
      .eq("business_id", actor.businessId) : {data:[],error:null};
    const byId = new Map((assets || []).map((asset) => [asset.id, asset]));
    // A purchase that was sent to be checked has photos from more than one person.
    const together = Boolean(assets?.some((asset) => asset.user_id !== actor.userId) && (await draftPeople(db, actor, draftId)).length);
    for (let index = 0; index < evidence.length; index++) {
      const line = evidence[index].line;
      const photoId=photoIds[index];if(!photoId)continue;
      const data = byId.get(photoId);
      if (
        assetError ||
        !data ||
        data.entity_id !== document.h.company_entity_id ||
        data.status !== "stored" ||
        (data.target_type === "draft"
          ? data.target_id !== draftId || data.line_id !== line.id ||
            (data.user_id !== actor.userId && !together && !(receipt && receipt.received_by === data.user_id &&
              receipt.document.lines.some(recorded => recorded.id === line.id &&
                [recorded.photo, ...receiptPartitions(recorded).map(partition => partition.photo)].includes(evidence[index].photo))))
          : data.target_type !== "product" || data.target_id !== line.pid)
      )
        throw new AuthError(
          "An item photo is unavailable in this purchase.",
          403,
        );
    }
    const totals = calculate(document, invoiceInterstate(document));
    const { data, error } = await db.rpc("share_post_purchase", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_actor: actor.userId,
      p_document: document,
      p_financial: { ...totals, tax: totals.igst + totals.cgst + totals.sgst },
      p_demo: actor.isDemo,
    });
    if(error?.message.includes('private_draft'))throw new AuthError('Invoice not found.',404);
    if(error && /duplicate_supplier_invoice/.test(error.message))
      return NextResponse.json({error:'This supplier invoice is already recorded.',duplicates:await purchaseDuplicates(actor,document)}, {status:409,headers:{'Cache-Control':'no-store'}});
    if (error) {
      const failure = purchasePostFailure(error, Number(document.h.item_identity_version));
      // Stable categories only: database messages may contain private invoice values.
      console.warn('purchase_post_rejected', { reason: failure.code, databaseCode: error.code });
      await notePosting({ actor, name: 'purchase.failed', operationId: draftId, entityType: 'purchase_entry', outcome: 'refused', httpStatus: failure.status, message: failure.code });
      return NextResponse.json({error: failure.message, code: failure.code}, {
        status: failure.status, headers: {'Cache-Control': 'no-store'},
      });
    }
    if (!actor.isDemo && data.stage === 'posted') {
      try {
        const payloadSnapshot = await deriveAccountingSnapshot(
          db,
          actor.businessGroupId,
          "purchase_entry",
          String(data.purchaseId),
        );
        if (payloadSnapshot)
          await AccountingService.enqueueAfterOperationalSuccess({
            businessId: actor.businessId,
            entityType: "purchase_entry",
            entityId: String(data.purchaseId),
            payloadSnapshot,
          });
      } catch {
        /* Existing durable accounting retry handles downstream failure. */
      }
    }
    await notePosting({ actor, name: 'purchase.created', operationId: draftId, entityType: 'purchase_entry',
      entityId: String(data?.purchaseId || ''), outcome: receipt?.stage === 'posted' ? 'replay' : 'first' });
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return e instanceof AuthError
      ? authErrorResponse(e)
      : NextResponse.json(
          {
            error:
              "Could not post. Keep the draft and check status before trying again.",
          },
          { status: 503 },
        );
  }
}
