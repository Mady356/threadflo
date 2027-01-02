import { NextResponse } from "next/server";
import {
  requireOperationalActor,
  assertOperationRole,
} from "@/lib/server/operational/authz";
import { allowedEntities, UUID } from "@/lib/server/sales-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import {boundedBody} from '@/lib/server/vision-storage';
import {searchPurchaseWorklist} from '@/lib/server/purchase-home-search';
import {withDraftTotals} from '@/lib/server/purchase-draft-totals';
import {openPurchaseReceipts} from '@/lib/server/purchase-open-receipts';
import {savedPurchaseFor,savedPurchasesFor,seesBuyingPrices} from '@/lib/buying-prices';
import {enrichPurchaseRecords} from '@/lib/server/purchase-records-summary';
/** Read-only paginated worklist. POST keeps local IDs out of URL/logs. */
export async function POST(request: Request) {
  try {
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, 'purchase_inward');
    const {entity, stage, offset = 0, localIds = [], search = '', returnsOnly=false, recordsOnly=false, toReceive=false} = await (await boundedBody(request, 65536)).json();
    if(typeof returnsOnly!=='boolean'||returnsOnly&&stage==='draft')throw new AuthError('Invalid return list.',400);
    if(typeof recordsOnly!=='boolean'||recordsOnly&&(stage==='draft'||returnsOnly))throw new AuthError('Invalid Purchase records list.',400);
    if(typeof toReceive!=='boolean'||toReceive&&stage!=='posted')throw new AuthError('Invalid receiving list.',400);
    if(typeof search!=='string'||search.length>100)throw new AuthError('Invalid purchase search.',400);
    if (typeof entity !== 'string' || !UUID.test(entity) || !['draft','received','posted'].includes(stage) || !Number.isInteger(offset) || offset < 0 || offset > 100000 || !Array.isArray(localIds) || localIds.length > 500 || localIds.some(id => typeof id !== 'string' || id.length > 100)) throw new AuthError('Invalid worklist page.', 400);
    const db = createSupabaseAdminClient();
    await assertCaptureAccess(db, actor, entity, 'invoice');
    if(toReceive)return NextResponse.json({toReceive:savedPurchasesFor(actor.role,await openPurchaseReceipts(db,actor,entity))},{headers:{'Cache-Control':'private, no-store'}});
    const result = search.trim()?{data:await searchPurchaseWorklist(db,actor,entity,stage,search,offset),error:null}:await db.rpc('purchase_worklist_page', {p_business: actor.businessId, p_actor: actor.userId, p_entity: entity, p_stage: stage, p_offset: offset, p_local_ids: localIds});
    if (result.error) throw new AuthError('Purchase summaries unavailable. Apply migration 049 and retry. Device drafts are retained.', 503);
    if(recordsOnly)return NextResponse.json({...result.data,receipts:savedPurchasesFor(actor.role,await enrichPurchaseRecords(db,actor,entity,result.data.receipts||[]))},{headers:{'Cache-Control':'private, no-store'}});
    if(returnsOnly){
      const receipts=result.data.receipts||[],eligible=receipts.length?await db.rpc('purchase_return_eligible_ids',{p_business:actor.businessId,p_group:actor.businessGroupId,p_actor:actor.userId,p_ids:receipts.map((receipt:any)=>receipt.purchase_id)}):{data:[],error:null};if(eligible.error)throw new AuthError('Eligible return purchases unavailable. Install the reviewed Purchase return migration.',503);
      const rows=receipts.filter((receipt:any)=>(eligible.data||[]).includes(receipt.purchase_id));
      // The lightweight worklist intentionally omits invoice details. Enrich
      // return cards from the original purchase, never from its receipt date
      // or an absent source-total coerced to zero.
      const originals=rows.length?await db.from('purchase_entries').select('id,invoice_date,total').eq('business_group_id',actor.businessGroupId).eq('company_entity_id',entity).in('id',rows.map((receipt:any)=>receipt.purchase_id)):{data:[],error:null};
      if(originals.error)throw new AuthError('Original purchase details unavailable. Retry loading eligible purchases.',503);
      const byId=new Map((originals.data||[]).map((purchase:any)=>[purchase.id,purchase]));
      return NextResponse.json({...result.data,receipts:rows.map((receipt:any)=>{const original=byId.get(receipt.purchase_id) as {invoice_date:string;total:number|string}|undefined;return original?{...receipt,document:{...receipt.document,h:{...receipt.document.h,date:original.invoice_date},sourceTotal:original.total==null?undefined:Number(original.total)}}:receipt;})},{headers:{'Cache-Control':'private, no-store'}});
    }
    const page=stage==='draft'?{...result.data,drafts:await withDraftTotals(db,actor,result.data.drafts||[])}:result.data;
    if(page.receipts)page.receipts=savedPurchasesFor(actor.role,page.receipts);
    return NextResponse.json(page, {headers: {'Cache-Control': 'private, no-store'}});
  } catch (error) { return authErrorResponse(error); }
}
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, "purchase_inward");
    const entity = new URL(request.url).searchParams.get("entity") || "";
    if (!UUID.test(entity) || !(await allowedEntities(actor)).includes(entity))
      throw new AuthError("Branch unavailable.", 403);
    const db = createSupabaseAdminClient();
    await assertCaptureAccess(db,actor,entity,'invoice');
    const results = await Promise.all([
      db
        .from("voucher_drafts")
        .select("draft_key,saved_at,document")
        .eq("business_id", actor.businessId)
        .eq("user_id", actor.userId)
        .eq("document->>form", "pe")
        .eq("document->h->>company_entity_id", entity)
        .order("updated_at", { ascending: false })
        .limit(200),
      db
        .from("purchase_invoice_receipts")
        .select("document,stage,purchase_id,draft_id,received_at")
        .eq("business_id", actor.businessId)
        .eq("document->h->>company_entity_id", entity)
        .order("received_at", { ascending: false })
        .limit(200),
      db
        .from("purchase_draft_discards")
        .select("draft_id,draft_key")
        .eq("business_id", actor.businessId)
        .eq("user_id", actor.userId),
      db.from('purchase_photo_cleanup').select('draft_id,status,error').eq('business_id',actor.businessId).eq('user_id',actor.userId).neq('status','completed').limit(50),
    ]);
    if (results.slice(0,3).some((r) => r.error))
      throw new AuthError(
        "Purchase records unavailable. Verify migration 042 and retry. Device drafts are retained.",
        503,
      );
    return NextResponse.json(
      {
        // A draft copy of a purchase that is already saved holds its amounts: staff get it without them.
        drafts: seesBuyingPrices(actor.role) ? results[0].data : (results[0].data || []).map((draft) =>
          (results[1].data || []).some((receipt) => receipt.stage === "posted" && receipt.draft_id === draft.document?.id) ? { ...draft, document: savedPurchaseFor(actor.role, draft.document) } : draft),
        receipts: savedPurchasesFor(actor.role, results[1].data),
        discarded: results[2].data?.map((r) => r.draft_id),
        cleanup:(results[3].data||[]).map(r=>({...r,key:results[2].data?.find(d=>d.draft_id===r.draft_id)?.draft_key})),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return authErrorResponse(e);
  }
}
