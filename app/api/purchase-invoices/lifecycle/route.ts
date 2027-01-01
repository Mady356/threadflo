import {instrumentRoute} from '@/lib/server/performance';
import { NextResponse } from 'next/server';
import { AuthError, authErrorResponse } from '@/lib/server/auth';
import { assertOperationRole, requireOperationalActor } from '@/lib/server/operational/authz';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { boundedBody } from '@/lib/server/vision-storage';
import { calculate, type VoucherDocument } from '@/lib/threadflo/voucher-config';
import { invoiceInterstate, validatePurchaseAction } from '@/lib/threadflo/purchase-invoice';
import { deriveAccountingSnapshot } from '@/lib/server/operational/accounting-source';
import { AccountingService } from '@/lib/integrations/accounting';
import {assertDurableInvoiceSource} from '@/lib/server/invoice-source-guard';
import { VOICE_NEEDS_CHECK, voiceNeedsCheck } from '@/lib/voice/purchase-rule';
import {assertReceiptAccess,purchaseDraftAccess} from '@/lib/server/purchase-record-access';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
async function handleGET(request:Request){
  try {
    const actor=await requireOperationalActor();const id=new URL(request.url).searchParams.get('id')||'';
    if(!UUID.test(id))throw new AuthError('Invalid invoice identifier',400);
    const db=createSupabaseAdminClient();
    const {data,error}=await db.from('purchase_invoice_receipts').select('document,stage,purchase_id,received_by').eq('business_id',actor.businessId).eq('business_group_id',actor.businessGroupId).or(`draft_id.eq.${id},purchase_id.eq.${id}`).maybeSingle();
    if(error)throw new AuthError('Invoice lifecycle unavailable. Apply migration 026.',503);
    if(!data)return json({document:null});
    await assertReceiptAccess(db,actor,data);
    return json({document:data.document,stage:data.stage,purchase_id:data.purchase_id});
  }catch(e){return e instanceof AuthError?authErrorResponse(e):json({error:'Could not load invoice'},503);}
}
async function handlePOST(request:Request){
  try {
    if(request.headers.get('origin')&&request.headers.get('origin')!==new URL(request.url).origin)throw new AuthError('Request not allowed',403);
    const actor=await requireOperationalActor({write:true});assertOperationRole(actor.role,'purchase_inward');
    const {action,document:doc}=await (await boundedBody(request,1024*1024)).json() as {action:'receive'|'post';document:VoucherDocument};
    if(!['receive','post'].includes(action))throw new AuthError('Invalid action',400);
    if(action==='post'&&!['owner','admin','manager'].includes(actor.role))throw new AuthError('An owner or manager must approve posting.',403);
    try{validatePurchaseAction(doc,action);}catch(e){throw new AuthError(e instanceof Error?e.message:'Invalid invoice',400);}
    const id=String(doc.h.purchase_draft_id||doc.id);
    if(!UUID.test(id)||!UUID.test(String(doc.h.company_entity_id))||!UUID.test(String(doc.h.party))||!UUID.test(String(doc.h.godown)))throw new AuthError('Choose saved supplier and location records before receiving.',400);
    const db=createSupabaseAdminClient();
    const receipt=await purchaseDraftAccess(db,actor,id,String(doc.h.company_entity_id));
    if(receipt){
      doc.sourceUrl=receipt.document.sourceUrl;
      doc.source=receipt.document.source;
      doc.h.capture_pages=receipt.document.h.capture_pages;
      doc.h.invoice_ingestion=receipt.document.h.invoice_ingestion;
    }
    // Voice entry: once a purchase is recorded as spoken it stays spoken, and without a bill photo only an owner or manager may receive it.
    if(receipt?.document.h.purchase_voice_entry===true)doc.h.purchase_voice_entry=true;
    if(voiceNeedsCheck(doc,actor.role))throw new AuthError(VOICE_NEEDS_CHECK,403,'voice_needs_check');
    await assertDurableInvoiceSource(actor,{draftId:id,ingestionId:doc.h.invoice_ingestion?String(doc.h.invoice_ingestion):undefined},receipt);
    const totals=calculate(doc,invoiceInterstate(doc));
    const {data,error}=await db.rpc('transition_purchase_invoice',{
      p_business_id:actor.businessId,p_group_id:actor.businessGroupId,p_actor:actor.userId,p_draft_id:id,p_action:action,
      p_document:doc,p_financial:{...totals,tax:totals.igst+totals.cgst+totals.sgst},p_is_demo:actor.isDemo,
    });
    if(error?.message.includes('private_draft'))throw new AuthError('Invoice not found.',404);
    if(error){const message=/outside_business|business_mismatch/.test(error.message)?'A linked record belongs to another business.':/duplicate_supplier_invoice/.test(error.message)?'This supplier invoice has already been received.':/received_stock_is_locked/.test(error.message)?'Received stock cannot be changed here. Reopen the receipt; use a return for stock corrections.':/supplier_total_mismatch/.test(error.message)?'Resolve the total difference before posting.':/function|schema cache/.test(error.message)?'Apply migration 026 before receiving or posting.':'Could not save this invoice. Your draft is retained.';throw new AuthError(message,409);}
    if(action==='post'&&!actor.isDemo){
      try{const payloadSnapshot=await deriveAccountingSnapshot(createSupabaseAdminClient(),actor.businessGroupId,'purchase_entry',String(data.purchaseId));if(payloadSnapshot)await AccountingService.enqueueAfterOperationalSuccess({businessId:actor.businessId,entityType:'purchase_entry',entityId:String(data.purchaseId),payloadSnapshot});}
      catch{ /* The accounting source is durable and can be retried through existing accounting sync. */ }
    }
    return json(data);
  }catch(e){return e instanceof AuthError?authErrorResponse(e):json({error:'Could not save invoice. Your draft is retained.'},400);}
}

export const GET=instrumentRoute('purchase-detail',handleGET);

export const POST=instrumentRoute('purchase-mutation',handlePOST);
