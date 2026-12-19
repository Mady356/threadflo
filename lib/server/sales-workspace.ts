import { isConflictCode } from "@/lib/server/conflict-code";
import { priceChangedMessage, priceChangedOverrideMessage, staleCataloguePrice } from "@/lib/threadflo/sales-price-change";
import { resolveSalesTax } from "./sales-tax";
import { assertDraftVisible, visibleSalesVisit } from "./store-record-visibility";
import {saleableForOrderLine} from "@/lib/threadflo/retail-workflow";
import {actualVariantFacts} from '@/lib/threadflo/catalogue-filters';
import {pieceMatchesRequested} from '@/lib/threadflo/sales-variant';
import {receiptSellingPrice,knownSellingPrice} from '@/lib/threadflo/sales-pricing';
import { AuthError } from "./auth";
import { loadBranchFacts, uuidPattern as UUID } from "./operational/branch-facts";
import {
  requireOperationalActor,
  assertOperationRole,
  type OperationalActor,
  hashPayload,
} from "./operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { salesLocalDB } from "./sales-database";
import { headers } from "next/headers";
import { timingSafeEqual } from "node:crypto";
import {
  cash,
  paymentAllocation,
  validateVisit,
  visitTotals,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { customerMobile, optionalCustomerPhone } from "@/lib/threadflo/customer-details";
import { requireDeferredRefundLedger, requireOptionalRefundReference } from "./sales-refund-capability";
import {salesFinancialState} from './sales-finance';
import {invoiceBalance,allocateKeptPaise} from '@/lib/threadflo/sales-finance';
import {collectionAllocation,collectionToday} from '@/lib/threadflo/sales-collection';
import {validHandoverConfirmation} from '@/lib/threadflo/sales-handover';
import {salesReturnDocuments} from './sales-return-documents';
import {salesExchangeLinks} from './sales-exchange-links';

export { UUID };
export const adminRole = (role: string) =>
  ["owner", "admin", "manager"].includes(role);
export async function salesActor(write = false) {
  if (salesLocalDB()) {
    const token = process.env.THREADFLO_SALES_TEST_TOKEN || "",
      supplied = (await headers()).get("x-sales-test-token") || "";
    if (
      !token ||
      token.length !== supplied.length ||
      !timingSafeEqual(Buffer.from(token), Buffer.from(supplied))
    )
      throw new AuthError("Local fixture authentication required", 401);
    return {
      userId: "20000000-0000-4000-8000-000000000001",
      businessId: "20000000-0000-4000-8000-000000000002",
      businessGroupId: "20000000-0000-4000-8000-000000000003",
      role: "owner",
      isDemo: true,
    } as OperationalActor;
  }
  const actor = await requireOperationalActor({ write });
  assertOperationRole(actor.role, "sale");
  return actor;
}
export async function allowedEntities(actor: OperationalActor) {
  const privileged = adminRole(actor.role);
  const { groupEntities, grants } = await loadBranchFacts(actor, {
    includeGrants: !privileged,
    local: salesLocalDB(),
    unavailableMessage: "Could not verify location access",
  });
  if (privileged) return groupEntities;
  return groupEntities.filter((id) => grants.some((grant) =>
    grant.company_entity_id === id &&
    grant.permissions?.view === true &&
    grant.permissions?.sales_entry !== false &&
    grant.permissions?.browse_sale_products !== false,
  ));
}
export async function requireVisit(actor: OperationalActor, id: string) {
  if (!UUID.test(id)) throw new AuthError("Invalid visit identifier", 400);
  const db = salesDatabase(),
    entities = await allowedEntities(actor);
  const { data, error } = await db
    .from("sales_visits")
    .select("*")
    .eq("business_id", actor.businessId)
    .eq("id", id)
    .in("company_entity_id", entities)
    .maybeSingle();
  if (error)
    throw new AuthError(
      "Sales workspace unavailable. Apply migration 027 in staging first.",
      503,
    );
  if (!data)
    throw new AuthError("Visit not found in an authorised location", 404);
  assertDraftVisible(visibleSalesVisit(actor.userId, data));
  return data;
}
export async function visitDetails(actor: OperationalActor, id: string) {
  const row = await requireVisit(actor, id),
    db = salesDatabase();
  const [receipts, lines, events, credits, collections, returnHistory, exchangeHistory] = await Promise.all([
    db
      .from("sales_receipts")
      .select("*")
      .eq("visit_id", id)
      .order("created_at"),
    db.from("sales_visit_lines").select("*").eq("visit_id", id),
    db
      .from("sales_visit_events")
      .select("id,kind,created_at")
      .eq("visit_id", id)
      .order("created_at"),
    db.from("sales_return_resolutions").select("*").eq("visit_id", id),
    db.from("sales_collection_documents")
      .select("event_id,reference,accounting_date,amount,due_before,due_after,actual_received_total,snapshot,created_at")
      .eq("visit_id", id).eq("business_id",actor.businessId).eq("company_entity_id",row.company_entity_id).order("created_at"),
    salesReturnDocuments(actor,row),
    salesExchangeLinks(actor,row),
  ]);
  // Old deployments retain read access to their original invoices. Collections
  // fail closed below until the forward receipt-document migration is present.
  const missingCollections = collections.error && /42P01|PGRST205/.test(collections.error.code || "");
  if (collections.error && !missingCollections) throw new AuthError("Could not load linked collection records",503);
  if ([receipts, lines, events, credits].some((r) => r.error))
    throw new AuthError("Could not load the full sale record", 503);
  const ids = (lines.data || [])
    .map((l) => l.production_job_id)
    .filter(Boolean);
  const { data: work, error: workError } = ids.length
    ? await db
        .from("production_jobs")
        .select("id,status")
        .in("id", ids)
        .eq("company_entity_id", row.company_entity_id)
    : { data: [], error: null };
  if (workError)
    throw new AuthError("Could not check Production readiness", 503);
  const legacyIds = (lines.data || [])
    .filter((l) => l.task_id && !l.production_job_id)
    .map((l) => l.task_id);
  const legacy = legacyIds.length
    ? await db
        .from("alteration_requests")
        .select("id,status")
        .in("id", legacyIds)
    : { data: [], error: null };
  if (legacy.error)
    throw new AuthError("Could not check existing alteration readiness", 503);
  return {
    ...row,
    ...await (async()=>{const finance=await salesFinancialState(actor,row);return finance?{adjusted:finance.adjusted,balance_due:finance.balanceDue,amountCorrections:finance.adjustments,...(finance.returnAllocationVersion===1?{returnAllocationVersion:1 as const}:{}),...(finance.retainedBasisVersion===1?{remainingLineBasis:finance.lineBasis}:{})}:{};})(),
    invoice_number: row.document?.document?.h?.issued_invoice_number,
    receipts: receipts.data,
    collections: (collections.data || []).map(c=>({...c,
      accounting_date:c.accounting_date instanceof Date?`${c.accounting_date.getFullYear()}-${String(c.accounting_date.getMonth()+1).padStart(2,'0')}-${String(c.accounting_date.getDate()).padStart(2,'0')}`:String(c.accounting_date),
      amount:Number(c.amount),due_before:Number(c.due_before),due_after:Number(c.due_after),actual_received_total:Number(c.actual_received_total),
    })),
    collectionDocumentsAvailable: !missingCollections,
    returnDocuments: returnHistory.documents,
    returnDocumentsAvailable: returnHistory.available,
    returnDocumentsNext: returnHistory.next,
    exchangeLinks: exchangeHistory.links,
    exchangeLinksAvailable: exchangeHistory.available,
    exchangeLinksNext: exchangeHistory.next,
    lines: (lines.data || []).map((l) => ({
      ...l,
      quantity:Number(l.quantity),handed:Number(l.handed),returned:Number(l.returned),total:Number(l.total),
      alterationStatus: legacy.data?.find((t) => t.id === l.task_id)?.status || null,
      readiness: l.production_job_id
        ? work?.find((j) => j.id === l.production_job_id)?.status ===
          "completed"
          ? "Ready"
          : work?.find((j) => j.id === l.production_job_id)?.status === "active"
            ? "Being worked on"
            : "Awaiting work"
        : l.task_id
          ? ["ready", "completed", "collected"].includes(legacy.data?.find((t) => t.id === l.task_id)?.status || "")
            ? "Ready"
            : legacy.data?.find((t) => t.id === l.task_id)?.status === "in_progress"
              ? "Being worked on"
            : "Awaiting work"
          : "Ready",
    })),
    events: events.data,
    credits: credits.data,
  };
}
async function committedVisitDetails(actor:OperationalActor,id:string){
  try{return await visitDetails(actor,id);}catch{throw new AuthError("The original Sales operation was submitted, but its saved record could not be verified. Check the original result before retrying.",503);}
}
export async function salesCommand(
  actor: OperationalActor,
  body: {
    id: string;
    revision: number;
    eventId: string;
    action: string;
    document?: SalesVisit;
    payload?: Record<string, unknown>;
  },
  prepareOnly = false,
): Promise<any> {
  const { id, revision, eventId, action } = body;
  const requestHash = hashPayload(body);
  const payload: Record<string, unknown> = { ...body.payload, requestHash },
    db = salesDatabase();
  if (
    !UUID.test(id) ||
    !UUID.test(eventId) ||
    !Number.isInteger(revision) ||
    revision < 0
  )
    throw new AuthError("Invalid operation identity", 400);
  if (
    ![
      "save",
      "confirm",
      "no_purchase",
      "discard",
      "payment",
      "handover",
      "return",
      "exchange",
      "alteration_status",
    ].includes(action)
  )
    throw new AuthError("Unknown sales action", 400);
  const entities = await allowedEntities(actor);
  let financial: Record<string, unknown> = {};
  let commandAction = action;
  // Check committed event before mutable stock/pricing checks on an ambiguous retry.
  const { data: committed, error: eventError } = await db
    .from("sales_visit_events")
    .select("visit_id,business_id,actor_id,request_hash")
    .eq("id", eventId)
    .maybeSingle();
  if (eventError)
    throw new AuthError(
      "Sales workspace unavailable. Apply migration 027 first.",
      503,
    );
  if (committed) {
    if(committed.actor_id!==actor.userId)throw new AuthError("Operation identity belongs to another operator",403);
    if (committed.business_id !== actor.businessId || committed.visit_id !== id)
      throw new AuthError("Operation identity belongs to another visit", 409);
    if (committed.request_hash && committed.request_hash !== requestHash)
      throw new AuthError("Operation identity reused with changed inputs", 409);
    return committedVisitDetails(actor, id);
  }
  if (action === "exchange") {
    if (!adminRole(actor.role))
      throw new AuthError("A manager must authorise the exchange", 403);
    const v = body.document!,
      x = v?.exchange;
    if (!x) throw new AuthError("Choose the original return items", 400);
    const original = await requireVisit(actor, x.sourceId);
    if (original.revision !== x.sourceRevision)
      throw new AuthError(
        "Original sale changed. Review its current receipts and return quantities.",
        409,
      );
    const originalFinance=await salesFinancialState(actor,original,true);
    if (Number(originalFinance!.balanceDue)>0)
      throw new AuthError(
        "Original sale has an unpaid balance. Its allocation policy must be resolved before using return value for an exchange; no stock or money has been recorded.",
        409,
      );
    if (!original.customer_id || original.customer_id !== v.document.h.party)
      throw new AuthError(
        "The replacement must retain the identified original customer",
        403,
      );
    const { data: originalLines, error: lineError } = await db
      .from("sales_visit_lines")
      .select("*")
      .eq("visit_id", original.id);
    if (lineError)
      throw new AuthError("Could not verify original return quantities", 503);
    let value = 0;
    const seen = new Set<string>();
    for (const l of x.lines) {
      const line = originalLines?.find((r) => r.id === l.id);
      if (
        seen.has(l.id) ||
        !line ||
        !Number.isFinite(l.quantity) ||
        l.quantity <= 0 ||
        l.quantity > Number(line.handed) - Number(line.returned)
      )
        throw new AuthError("Return quantities changed", 409);
      seen.add(l.id);
      const kept=originalFinance?.lineBasis?.find(b=>b.lineId===line.id);
      value += originalFinance?.adjusted && kept
        ? allocateKeptPaise(kept.components.amount,l.quantity,kept.kept)/100
        : original.document.document.taxSnapshot
        ? cash((Number(line.total) * (Number(line.returned) + l.quantity)) / Number(line.quantity))
          - cash((Number(line.total) * Number(line.returned)) / Number(line.quantity))
        : cash((Number(line.total) * l.quantity) / Number(line.quantity));
    }
    if (!seen.size || value <= 0)
      throw new AuthError("Select the return quantities", 400);
    const preview = structuredClone(v);
    preview.document.h.exchange_preview_credit = value;
    const prepared = await salesCommand(actor, { ...body, action: "confirm", document: preview }, true);
    const total = Number(prepared.p_financial.net);
    if (value > total && !["Store credit", "Refund"].includes(x.residual || ""))
      throw new AuthError(
        "Replacement costs less than the return. Choose an authorised residual credit/refund resolution before confirming.",
        409,
      );
    const returnPrepared = await salesCommand(
      actor,
      {
        id: original.id,
        revision: original.revision,
        eventId: body.eventId,
        action: "return",
        payload: { outcome: "Exchange", location: x.location, lines: x.lines },
      },
      true,
    );
    const { error } = await db.rpc("sales_visit_command", {
      ...prepared,
      p_action: "exchange",
      p_document: prepared.p_document,
      p_payload: {
        ...prepared.p_payload,
        requestHash,
        sourceId: original.id,
        sourceRevision: original.revision,
        returnPayload: returnPrepared.p_payload,
      },
    });
    if (error?.code === "42501")
      throw new AuthError("You are not authorised to save this sale.", 403, "sales_scope_denied");
    if (error) throw new AuthError(error.message,["P0001","PT409","23502","23503","23505","23514","22P02","22003"].includes(String(error.code||""))?409:503);
    return committedVisitDetails(actor, id);
  }
  if (["save", "confirm", "no_purchase", "discard"].includes(action)) {
    const visit = structuredClone(body.document!);
    if (visit?.document) {
      delete visit.document.taxSnapshot;
      for (const key of ["irp_status", "irp_reason", "eway_status", "issued_invoice_number", "irn", "irp_acknowledgement", "irp_signed_qr", "irp_signed_invoice"]) delete visit.document.h[key];
    }
    body = { ...body, document: visit };
    try { validateVisit(visit, action === "confirm"); }
    catch (error) { throw new AuthError(error instanceof Error ? error.message : "Invalid sales visit", 400); }
    if (visit.id !== id || visit.document.id !== id)
      throw new AuthError("Visit identity changed", 400);
    if(Number(visit.document.h.retail_workflow_version)===1){
      const capability=await db.rpc('retail_sales_version',{});
      if(capability.error||capability.data!==1)throw new AuthError('The retail database update is required. Your cart is retained; no stock or sale was committed.',503);
    }
    const entity = String(visit.document.h.company_entity_id),
      loc = String(visit.document.h.godown);
    if (!entities.includes(entity))
      throw new AuthError("Selling location is not authorised", 403);
    const { data: location } = await db
      .from("inventory_locations")
      .select("id")
      .eq("id", loc)
      .eq("company_entity_id", entity)
      .maybeSingle();
    if (!location)
      throw new AuthError("Choose an authorised selling location", 400);
    let permissionIntent:Record<string,unknown>={};
    try{permissionIntent=JSON.parse(String(visit.document.h.customer_contact_permission||'{}'));}catch{throw new AuthError('Contact permission is invalid. Your cart is retained.',400);}
    if(visit.document.h.customer_context==='verified'||permissionIntent.commandId){const ready=await db.rpc('retail_customer_version',{});if(ready.error||ready.data!==1)throw new AuthError('Customer verification and permission need the retail database update. Your cart is retained.',503);}
    const current=await db.from('sales_visits').select('id,customer_id,company_entity_id,location_id,document,status,created_by').eq('business_id',actor.businessId).eq('id',id).maybeSingle();
    if (action === "save" && current.data?.document?.document?.h?.irp_status &&
        !["not_required"].includes(current.data.document.document.h.irp_status)) {
      visit.document.h.irp_status = "review";
      visit.document.h.irp_reason = "Review the draft again before issuing or submitting to IRP.";
    }
    if(current.error)throw new AuthError('Could not verify the current visit.',503);
    if (current.data) {
      assertDraftVisible(visibleSalesVisit(actor.userId, current.data));
      assertDraftVisible(entities.includes(current.data.company_entity_id));
    }
    if(Number(current.data?.document?.document?.h.retail_workflow_version)===1&&Number(visit.document.h.retail_workflow_version)!==1)throw new AuthError('This saved visit requires the retail workflow. Reload it without changing its version.',409);
    if(current.data&&Number(visit.document.h.retail_workflow_version)===1&&(current.data.company_entity_id!==entity||current.data.location_id!==loc||(current.data.customer_id&&current.data.customer_id!==visit.document.h.party)))
      throw new AuthError('Save this visit and open a separate visit for another customer or store.',409);
    if(visit.document.h.customer_context==='verified'){
      const saved=current.data?.document?.document?.h;
      const alreadyAttached=saved?.customer_context==='verified'&&saved.party===visit.document.h.party&&saved.customer_verification_id===visit.document.h.customer_verification_id;
      if(!alreadyAttached){
        const proof=String(visit.document.h.customer_verification_id||'');
        if(!UUID.test(proof))throw new AuthError('Sign in the customer again.',403);
        const evidence=await db.from('retail_customer_challenges').select('customer_id,consumed_at,expires_at,failed').eq('id',proof).eq('business_id',actor.businessId).eq('entity_id',entity).eq('actor_id',actor.userId).maybeSingle();
        if(evidence.error||!evidence.data||evidence.data.failed||!evidence.data.consumed_at||Date.parse(evidence.data.expires_at)<Date.now()||evidence.data.customer_id!==visit.document.h.party)throw new AuthError('Customer verification expired or does not match this visit. Sign in again or use authorised staff lookup.',403);
      }
    }
    if (action === "confirm") {
      // Fail closed on older deployments: never invoke the auto-job transaction.
      if (visit.document.lines.some((line) => line.service)) {
        const capability = await db.rpc("sales_manual_alterations_version", {});
        if (capability.error || capability.data !== 1)
          throw new AuthError("Manual alterations need database migration 065. Your draft is safe; no sale or Production job was created.", 503);
      }
      let buyer: { id: string; name: string; metadata?: Record<string, unknown> } | undefined;
      if (visit.document.h.party) {
        const customer = await db.from("customers").select("id,name,phone,metadata")
        .eq("id", String(visit.document.h.party))
        .eq("business_group_id", actor.businessGroupId).maybeSingle();
      if (customer.error) throw new AuthError("Could not verify customer details. Retry checkout.", 503);
      if (!customer.data || !String(customer.data.name || "").trim())
        throw new AuthError("Choose a customer with a name before checkout.", 400);
      let savedPhone: string, selectedPhone: string;
      try { savedPhone=optionalCustomerPhone(customer.data.phone); selectedPhone=optionalCustomerPhone(visit.document.h.mobile); }
      catch { throw new AuthError("Review the customer phone or leave it blank before checkout.",400); }
      if (savedPhone !== selectedPhone)
        throw new AuthError("Customer mobile changed. Select the customer again before checkout.", 409);
        buyer = customer.data;
      }
      const lines = visit.document.lines,
        productIds = Array.from(
          new Set(lines.map((l) => l.pid).filter(Boolean)),
        );
      if(lines.some(line=>line.requestedColour||line.requestedSize)){
        const capability=await db.rpc('sales_v2_variant_version',{});
        if(capability.error||capability.data!==1)throw new AuthError('Exact colour and size checkout needs the reviewed database update. Your cart is retained; nothing issued.',503);
      }
      if(lines.some(l=>l.sourceSalesOrderId)){
        const balance=await db.rpc('sales_v2_reservation_balance_version',{});
        if(balance.error||balance.data!==1)throw new AuthError('Partial order invoicing requires the reviewed reservation-balance update. Your selection and prices are retained; nothing issued.',503);
        const capability=await db.rpc('sales_v2_fulfilment_version',{});
        if(capability.error||capability.data!==1)throw new AuthError('SO fulfilment needs its reviewed database update. Nothing issued.',503);
        if(lines.some(l=>l.sourceSalesOrderId&&(!UUID.test(String(l.sourceSalesOrderId))||!UUID.test(String(l.sourceSalesOrderLineId))||!Number.isInteger(Number(l.sourceSalesOrderRevision)))))throw new AuthError('Reload the original Sales Order allocation.',400);
      }
      if (
        new Set(lines.map((l) => l.id)).size !== lines.length ||
        lines.some((l) => !UUID.test(l.id))
      )
        throw new AuthError("Invalid sale line identity", 400);
      const [products, stock] = await Promise.all([
        db.from("products").select("*").eq("business_group_id", actor.businessGroupId).in("id", productIds),
        db.from("inventory_units").select("*").eq("location_id", loc).in("product_id", productIds),
      ]);
      if (products.error || stock.error) throw new AuthError("Could not validate stock and pricing", 503);
      // A colourway without its own price sells at its design's configured price.
      const designIds = [...new Set((products.data || []).map((p) => p.parent_product_id).filter(Boolean))];
      const designs = designIds.length
        ? await db.from("products").select("*").eq("business_group_id", actor.businessGroupId).in("id", designIds)
        : { data: [], error: null };
      if (designs.error) throw new AuthError("Could not validate stock and pricing", 503);
      const masterIds =
        [...(products.data || []), ...(designs.data || [])].map((p) => p.item_master_id).filter(Boolean);
      const masters = masterIds.length
        ? await db
            .from("item_masters")
            .select("*")
            .in("id", masterIds)
            .eq("business_group_id", actor.businessGroupId)
        : { data: [], error: null };
      if (masters.error)
        throw new AuthError("Could not validate Item Master pricing", 503);
      for (const line of lines) {
        const product = products.data?.find((p) => p.id === line.pid);
        if(line.serviceOnly===true){
          const source=await db.rpc('sales_v2_custody_read',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_actor:actor.userId,p_id:String(line.sourceCustodyId||'')});
          const custody=source.data?.custody;
          if(source.error||source.data?.version!==1||!custody||custody.stage!=='ready'||source.data.invoice||custody.customer_id!==visit.document.h.party||custody.location_id!==loc||custody.revision!==line.sourceCustodyRevision||Number(line.qty)!==1||!product)throw new AuthError('Customer garment custody changed. Reload the service before billing.',409);
        }
        if (!line.pid) {
          if (!adminRole(actor.role) || !line.custom)
            throw new AuthError("Custom orders require a manager", 403);
        } else if (!product)
          throw new AuthError("Product is outside this business", 403);
        const units =
          stock.data?.filter(
            (u) =>
              u.product_id === line.pid &&
              saleableForOrderLine(u,line),
          ) || [];
        if (
          line.pid && !line.serviceOnly &&
          // Exact stock is checked below per original stock id, including the
          // sum of every cart allocation of that id. A source-bound SO line
          // cannot count another SO's holds in its own eligible pool, so
          // comparing that pool against all same-product cart demand rejects
          // otherwise valid combined invoices from distinct order holds.
          !(Number(visit.document.h.retail_workflow_version)===1 && line.stockId) &&
          units.reduce((n, u) => n + number(u.quantity), 0) <
            lines
              .filter((l) => l.pid === line.pid)
              .reduce((n, l) => n + number(l.qty), 0)
        )
          throw new AuthError(
            `${line.name}: stock changed. Review availability here.`,
            409,
          );
        if (
          product &&
          (product.piece_serial || product.metadata?.piece_serial) &&
          lines
            .filter((l) => l.pid === line.pid)
            .reduce((n, l) => n + number(l.qty), 0) > 1
        )
          throw new AuthError("A unique piece cannot be billed twice", 409);
        if (Number(visit.document.h.retail_workflow_version)===1 && line.pid && !line.serviceOnly) {
          const selected=units.find(u=>u.id===line.stockId);
          if(!selected || Number(line.qty)>Number(selected.quantity)) throw new AuthError(`${line.name}: select its exact available piece or lot.`,409);
          if(String(selected.metadata?.physicalIdentityVersion)==='1' && (Number(line.qty)!==1 || selected.barcode!==line.stockBarcode || Number(selected.metadata?.pieceRevision||0)!==Number(line.stockRevision))) throw new AuthError(`${line.name}: this piece changed. Select it again.`,409);
          if(selected.metadata?.pieceColour && selected.metadata.pieceColour!==line.pieceColour)throw new AuthError(`${line.name}: its recorded colour changed. Reload this piece.`,409);
          const facts=actualVariantFacts(product||{},masters.data?.find(m=>m.id===product?.item_master_id));
          if(!pieceMatchesRequested(line,{colour:String(selected.metadata?.pieceColour||facts.colour),size:String(selected.metadata?.pieceSize||selected.metadata?.size||facts.size)},String(line.pieceColour||'')))throw new AuthError(`${line.name}: the selected stock does not match its colour and size. Select matching stock again.`,409);
          if(lines.filter(l=>l.stockId===line.stockId).reduce((n,l)=>n+number(l.qty),0)>Number(selected.quantity))throw new AuthError('The same piece or lot is allocated more than once.',409);
        }
        const wholesale = visit.document.h.sale_type === "Wholesale";
        const master = masters.data?.find((m) => m.id === product?.item_master_id);
        line.reviewed_unit = master?.default_unit || product?.metadata?.unit || (line.serviceOnly ? 'service' : "pcs");
        const wholesaleRate = master?.wholesale_rate ?? product?.wholesale_rate;
        const design = designs.data?.find((d) => d.id === product?.parent_product_id);
        const retailStandard=receiptSellingPrice(units.find(u=>u.id===line.stockId),product||{},master,design,masters.data?.find((m) => m.id === design?.item_master_id));
        const standard = (wholesale ? knownSellingPrice(wholesaleRate) : null) ?? retailStandard;
        const otherOverride = (wholesale && wholesaleRate == null) || standard == null ||
            visit.document.h.tax_inclusive !== true ||
            ["freight", "packing", "other_ch"].some(key => number(visit.document.h[key]) > 0) ||
            number(line.disc) > 0 ||
            number(visit.document.h.discount_ch) > 0 ||
            number(line.serviceCharge) > 0;
        if (!adminRole(actor.role) && (otherOverride || cash(standard) !== cash(line.rate)))
          throw new AuthError(
            // When only the price differs, the catalogue price most likely changed while the cart was open:
            // say so, instead of implying the employee overrode the price.
            otherOverride
              ? "A manager must approve this price or discount override."
              : priceChangedMessage(String(line.name || product?.title || "This item"), Number(standard), Number(line.rate)),
            403,
          );
        // Owners and managers may sell at any price, but not unknowingly at an
        // automatic price the catalogue has since changed: warn, and accept the
        // cart price once it is applied with Edit item price (priceOverridden).
        if (adminRole(actor.role) && staleCataloguePrice(line, standard, cash))
          throw new AuthError(
            priceChangedOverrideMessage(String(line.name || product?.title || "This item"), Number(standard), Number(line.rate)),
            409,
            "sales_price_changed",
          );
        if (
          number(line.serviceCharge) < 0 ||
          !Number.isFinite(Number(line.serviceCharge || 0))
        )
          throw new AuthError("Invalid service charge", 400);
        if (
          line.service &&
          (!String(line.instructions || "").trim() ||
            !line.readyDate ||
            line.handover === "Take now")
        )
          throw new AuthError(
            "Alterations need instructions, a ready date and later handover.",
            400,
          );
        if (
          line.handover === "Deliver" &&
          !String(line.deliveryAddress || "").trim()
        )
          throw new AuthError(
            "Enter delivery instructions for each delivery item",
            400,
          );
        if (line.reference) {
          const id = String(line.reference).match(
            /^\/api\/sales\/media\?id=([0-9a-f-]{36})$/i,
          )?.[1];
          if (!id || !UUID.test(id))
            throw new AuthError(
              "Attach a private reference to this visit before confirming",
              400,
            );
          const asset = await db
            .from("media_assets")
            .select("metadata")
            .eq("id", id)
            .eq("business_group_id", actor.businessGroupId)
            .maybeSingle();
          if (asset.error)
            throw new AuthError("Could not verify reference ownership", 503);
          if (asset.data?.metadata?.salesVisit !== visit.id)
            throw new AuthError("Reference does not belong to this visit", 403);
        }
      }
      const { eligibility } = await resolveSalesTax(actor, visit.document, products.data || [], buyer);
      if (eligibility.status !== "not_required") {
        if (prepareOnly) throw new AuthError(`${eligibility.reason} The replacement is still a draft.`, 422);
        commandAction = "save";
      }
      if (commandAction === "confirm") {
        const t = visitTotals(visit);
        if (!Number.isFinite(t.net) || t.net < 0)
          throw new AuthError("Invalid sale total", 400);
        let creditAmount = 0;
        delete payload.advanceAmount;
        if(visit.advanceAllocations?.length){
          if(visit.exchange||visit.document.h.apply_return_credit||!visit.document.h.party||visit.advanceAllocations.length>100||new Set(visit.advanceAllocations.map(a=>a.id)).size!==visit.advanceAllocations.length)throw new AuthError('Review the source advances for this order.',400);
          const sources=[...new Set(lines.map(l=>String(l.sourceSalesOrderId||'')).filter(Boolean))],available:{id:string;remaining:number}[]=[];
          for(const order of sources){const source=await db.rpc('sales_v2_order_fulfilment',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_actor:actor.userId,p_order:order});if(source.error||source.data?.version!==1||source.data.order.customer.id!==visit.document.h.party)throw new AuthError('Could not verify the original advance receipt.',409);available.push(...source.data.advances);}
          for(const claim of visit.advanceAllocations){const original=available.find(a=>a.id===claim.id);if(!original||!Number.isFinite(claim.amount)||claim.amount<=0||Math.abs(claim.amount*100-Math.round(claim.amount*100))>1e-6||claim.amount>Number(original.remaining))throw new AuthError('This advance changed or was already applied. Review its original receipt.',409);creditAmount=cash(creditAmount+claim.amount);}
        }
        delete payload.adjustmentCredits;delete payload.creditAmounts;delete payload.creditAllocations;
        payload.creditIds = [];
        if(visit.credits?.length){
          if(visit.exchange||visit.document.h.apply_return_credit||!UUID.test(String(visit.document.h.party||'')))throw new AuthError('Choose one customer credit path for this invoice.',400);
          if(visit.credits.length>100||new Set(visit.credits.map(c=>c.id)).size!==visit.credits.length)throw new AuthError('Review the selected credits.',400);
          const available=await db.rpc('sales_v2_customer_credits',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_actor:actor.userId,p_customer:visit.document.h.party});
          if(available.error||available.data?.version!==1)throw new AuthError('Could not verify customer credit. Nothing issued.',503);
          for(const allocation of visit.credits){
            const source=(available.data.credits as {id:string;kind:string;remaining:number}[]).find(c=>c.id===allocation.id&&c.kind===allocation.kind);
            if(!source||!Number.isFinite(allocation.amount)||allocation.amount<=0||Math.abs(allocation.amount*100-Math.round(allocation.amount*100))>1e-6||allocation.amount>Number(source.remaining))throw new AuthError('Customer credit changed or was already spent. Review its source.',409);
            creditAmount=cash(creditAmount+allocation.amount);
          }
          if(creditAmount>t.net)throw new AuthError('Credit exceeds this invoice.',400);
          payload.creditAllocations=visit.credits;
        }
        if (
          visit.document.h.apply_return_credit &&
          visit.document.h.return_source_visit_id
        ) {
          const source = await requireVisit(
            actor,
            String(visit.document.h.return_source_visit_id),
          );
          if (
            !source.customer_id ||
            source.customer_id !== visit.document.h.party
          )
            throw new AuthError(
              "Return credit belongs to a different customer",
              403,
            );
          const { data: credits, error } = await db
            .from("sales_return_resolutions")
            .select("id,credit_remaining")
            .eq("visit_id", source.id)
            .gt("credit_remaining", 0);
          if (error) throw new AuthError("Could not validate credit", 503);
          creditAmount = Math.min(
            t.net,
            (credits || []).reduce((n, c) => n + Number(c.credit_remaining), 0),
          );
          payload.creditIds = (credits || []).map((c) => c.id);
        }
        if (
          prepareOnly &&
          visit.exchange &&
          number(visit.document.h.exchange_preview_credit) > 0
        )
          creditAmount = Math.min(t.net, number(visit.document.h.exchange_preview_credit));
        const allocation = paymentAllocation(
          visit.payments,
          cash(t.net - creditAmount),
        );
        if (
          allocation.remaining > 0 &&
          (!visit.document.h.party || !adminRole(actor.role))
        )
          throw new AuthError(
            "Partial or credit sales require an identified customer and manager approval.",
            403,
          );
        payload.payments = allocation.allocations.filter((p) => p.amount > 0);
        payload.allowCredit = adminRole(actor.role);
        const roundingLine = t.lines.reduce((max, line) => line.amount > max.amount ? line : max).id;
        financial = {
          ...t,
          lines: t.lines.map(line => ({
            ...line,
            settledAmount: cash(line.amount + (line.id === roundingLine ? t.round : 0)),
          })),
        };
      }
    }
  } else {
    const record = await requireVisit(actor, id);
    if (!entities.includes(record.company_entity_id))
      throw new AuthError("Not authorised", 403);
    if (
      ["return", "handover"].includes(action) &&
      (!Array.isArray(payload.lines) || !payload.lines.length)
    )
      throw new AuthError("Select at least one item", 400);
    if (action === "return" && !adminRole(actor.role))
      throw new AuthError("A manager must authorise returns", 403);
    if (action === "return" && payload.returnAllocation !== undefined) {
      const split=payload.returnAllocation as Record<string,unknown>;
      const moneyKeys=["dueBefore","returnValue","balanceReduction","excess"];
      if (!split || Array.isArray(split) || split.version!==1 || Object.keys(split).length!==5 || moneyKeys.some(key=>typeof split[key]!=="number"||!Number.isFinite(split[key])||Number(split[key])<0||Math.abs(Number(split[key])*100-Math.round(Number(split[key])*100))>1e-6))
        throw new AuthError("Review the original invoice balance and return allocation.",400);
      const source=await salesFinancialState(actor,record,true);
      if(source?.returnAllocationVersion!==1)throw new AuthError("Unpaid-balance-first returns require their database update. Nothing new was submitted.",503);
    }
    if (action === "return" && payload.refundPayableVersion !== undefined &&
      (payload.refundPayableVersion !== 1 || payload.outcome !== "Refund" || !["Cash", "UPI", "Card", "Bank transfer"].includes(String(payload.refundMethod))))
      throw new AuthError("Choose a supported planned refund method.", 400);
    if (action === "return" && payload.refundPayableVersion === 1) {
      // Older Sales RPCs ignore unknown payload fields and record an inline
      // refund receipt. Fail closed until the atomic 103 extension is present.
      await requireDeferredRefundLedger(parameters => db.rpc("sales_refund_state", parameters), actor, record);
    }
    if(action==='return'&&payload.actualRefund){
      await salesFinancialState(actor,record,true);
      const payment=payload.actualRefund as {sent?:boolean;reference?:string};
      if(payload.outcome!=='Refund'||payload.refundPayableVersion!==1||payment.sent!==true||typeof payment.reference!=='string'||payment.reference.length>200)throw new AuthError('Confirm the actual refund and review its optional payment reference.',400);
      if(!payment.reference.trim())await requireOptionalRefundReference(()=>db.rpc('sales_v2_optional_refund_reference_version',{}));
    }
    if(action==='return'&&(payload.lines as Record<string,unknown>[]).some(line=>!['Unworn, tags on','Worn','Damaged','Sellable','Repair'].includes(String(line.condition))||!['Hold for check','Back to sale'].includes(String(line.disposition))))
      throw new AuthError('Choose a condition and disposition for every returned item.',400);
    if(action==='return'&&actor.role!=='owner'&&Array.isArray(payload.lines)&&(payload.lines as Record<string,unknown>[]).some(line=>line.disposition==='Back to sale'&&['Worn','Damaged','Repair'].includes(String(line.condition))))
      throw new AuthError('Damaged or unsaleable returns need owner approval before becoming available. Receive them on hold.',403);
    // Never trust a client-provided capability flag.
    payload.allowReadinessOverride = false;
    if (action === "handover") {
      const lines = payload.lines as {id:string;quantity:number}[];
      if (lines.length > 150 || new Set(lines.map(l=>l?.id)).size !== lines.length ||
        lines.some(l=>!l||!UUID.test(l.id)||!Number.isFinite(l.quantity)||l.quantity<=0||Math.abs(l.quantity*1000-Math.round(l.quantity*1000))>1e-6))
        throw new AuthError("Choose distinct original invoice items and valid handover quantities.",400);
      if (payload.handover !== undefined) {
        if (!validHandoverConfirmation(payload.handover)) throw new AuthError("Verify the actual handover method and recipient.",400);
        const capability=await db.rpc("sales_v2_handover_confirmation_version",{});
        if(capability.error||capability.data!==1)throw new AuthError("Physical handover confirmation requires its database update. Nothing new was submitted.",503);
      }
    }
    if (action === "handover" && payload.override) {
      const reason = String((payload.override as { reason?: unknown }).reason || "").trim();
      if (!adminRole(actor.role)) throw new AuthError("A manager must authorise readiness overrides", 403);
      if (reason.length < 5 || reason.length > 500) throw new AuthError("Enter a readiness override reason (5–500 characters)", 400);
      payload.override = { reason };
      payload.allowReadinessOverride = true;
    }
    if (action === "alteration_status" && (!UUID.test(String(payload.lineId)) || !["not_started", "in_progress", "ready"].includes(String(payload.status))))
      throw new AuthError("Choose an alteration item and valid status", 400);
    if (payload.accountingDate !== undefined) {
      const date=String(payload.accountingDate);
      const today=collectionToday();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>today||date<String(record.document.document.h.date)) throw new AuthError("Choose an accounting date on or after the invoice and no later than today",400);
      if (date<today&&!["owner","admin"].includes(actor.role))throw new AuthError("An owner or admin must authorise a backdated entry",403);
    }
    if (action === "payment") {
      const capability = await db.from("sales_collection_documents").select("event_id").eq("visit_id",id).limit(1);
      if(capability.error)throw new AuthError("Collections require the linked receipt migration before recording payment.",503);
      const amounts = payload.payments as SalesVisit["payments"];
      if (
        !Array.isArray(amounts) ||
        !amounts.length ||
        amounts.length > 4 ||
        new Set(amounts.map(p=>p.mode)).size !== amounts.length ||
        amounts.some((p) => !Number.isFinite(p.amount) || p.amount < 0 || (p.reference!==undefined && (typeof p.reference!=="string" || p.reference.length>200)))
      )
        throw new AuthError("Enter valid receipts", 400);
      const remaining = invoiceBalance({...record,...await (async()=>{const finance=await salesFinancialState(actor,record);return finance?{balance_due:finance.balanceDue}:{};})()});
      try{collectionAllocation(amounts,remaining);}catch(e){throw new AuthError(e instanceof Error?e.message:'Check the actual amounts received.',400);}
      payload.payments = paymentAllocation(
        amounts,
        remaining,
      ).allocations.filter((p) => p.amount > 0);
      if (!(payload.payments as unknown[]).length)
        throw new AuthError("Enter an amount received", 400);
    }
  }
  const parameters = {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_actor: actor.userId,
    p_id: id,
    p_revision: revision,
    p_event: eventId,
    p_action: commandAction,
    p_document: body.document || {},
    p_payload: payload,
    p_financial: financial,
    p_demo: actor.isDemo,
  };
  if (prepareOnly) return parameters;
  const { error } = await db.rpc("sales_visit_command", parameters);
  if (error) {
    const msg = error.message;
    // Relevant PR36 follow-up: an explicit PostgreSQL authorization exception
    // rolls back this RPC. It is not a lost response or an unknown commit.
    // Do not expose its table, function, SQL or internal scope details.
    if (error.code === "42501")
      throw new AuthError("You are not authorised to save this sale.", 403, "sales_scope_denied");
    // A transport failure may occur after the transaction committed. Only a
    // PostgreSQL rollback response can make a new financial identity safe.
    if(!["P0001","PT409","23502","23503","23505","23514","22P02","22003"].includes(String(error.code||""))&&!(isConflictCode(error.code)&&/^(review_return_balance_allocation|no_refund_due_review_return)$/.test(msg)))throw new AuthError("The original Sales operation could not be verified. Check its saved result before retrying.",503);
    if (msg.includes("private_draft")) throw new AuthError("Record not found in this account.", 404);
    throw new AuthError(
      /revision_conflict/.test(msg)
        ? "Another operator changed this visit. Reload the saved version before continuing."
        : /PGRST202|schema cache|function.*does not exist/.test(msg)
          ? "Apply migration 027 before using Sales v3."
          : /item_tax_profile_changed/.test(msg)
            ? "The tax profile changed before confirmation. Reload the product and review GST."
          : /selected_receipt_price_changed/.test(msg)
            ? "The selected receipt's preset price changed. Select that piece again or ask a manager to review this invoice price. Your cart is retained."
          : /selected_receipt_price_pending/.test(msg)
            ? "The selected receipt has no selling price. A manager must set this invoice price before issue. Your cart is retained."
          : /invoice_price_override_permission_required/.test(msg)
            ? "A manager must approve this invoice price. No stock or money was recorded."
          : /insufficient_stock/.test(msg)
            ? "Stock changed before confirmation. Your draft is retained."
            : msg,
      409,
      action === "return" && /revision_conflict|return_exceeds_handed_quantity|return_exceeds_unpaid_balance|return_exceeds_paid_amount|review_return_balance_allocation|no_refund_due_review_return|mixed_unpaid_exchange_requires_review/.test(msg) ? "return_not_committed" : undefined,
    );
  }
  // The write has already been acknowledged. A failed follow-up read (even a
  // new scope denial) cannot retroactively turn that commit into not-applied.
  return committedVisitDetails(actor,id);
}
