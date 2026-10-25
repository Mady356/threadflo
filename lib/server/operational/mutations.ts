/**
 * Server-side operational mutations.
 * Client submits authorized requests. Each posted workflow runs as one Postgres function.
 * Demo businesses never enqueue live accounting.
 */
import {createHash} from "node:crypto";
import { AccountingService } from "@/lib/integrations/accounting";
import type { AccountingLocalEntityType } from "@/lib/integrations/accounting/types";
import { AuthError } from "@/lib/server/auth";
import { deriveAccountingSnapshot } from "@/lib/server/operational/accounting-source";
import {
  assertOperationRole,
  beginIdempotency,
  commitIdempotency,
  failIdempotency,
  hashPayload,
  logOperationalFailure,
  requireOperationalActor,
  type OperationalActor,
} from "@/lib/server/operational/authz";
import { noteCommittedMutation, noteFailedMutation, noteIntegrationFailure } from "@/lib/observability/hooks";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type OperationalMutationRequest = {
  operation:
    | "godown_transfer"
    | "sale"
    | "purchase_inward"
    | "job_issue"
    | "job_receive"
    | "purchase_return"
    | "sales_return";
  idempotencyKey: string;
  payload: Record<string, unknown>;
  /** Client-supplied business id is ignored for auth — server derives membership. */
  claimedBusinessId?: string | null;
};

function assertSameBusiness(actor: OperationalActor, claimed?: string | null) {
  if (claimed && claimed !== actor.businessId && claimed !== actor.businessGroupId) {
    throw new AuthError("Forged or mismatched business id rejected.", 403);
  }
}

async function assertEntityOwnedByActor(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  companyEntityId: string,
) {
  if (!companyEntityId) throw new AuthError("Company entity is required.", 400);
  const { data } = await admin
    .from("company_entities")
    .select("id, business_group_id")
    .eq("id", companyEntityId)
    .maybeSingle();
  const groupId = String(data?.business_group_id || "");
  if (!data || (groupId !== actor.businessGroupId && groupId !== actor.businessId)) {
    throw new AuthError("Company entity is outside your business.", 403);
  }
}

async function assertProductsOwnedByActor(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  productIds: string[],
) {
  const ids = Array.from(new Set(productIds.filter(Boolean)));
  if (!ids.length) throw new AuthError("Product is required.", 400);
  const { data } = await admin
    .from("products")
    .select("id, business_group_id")
    .in("id", ids);
  const byId = new Map((data || []).map((row) => [String(row.id), String(row.business_group_id || "")]));
  for (const id of ids) {
    const groupId = byId.get(id);
    if (!groupId || (groupId !== actor.businessGroupId && groupId !== actor.businessId)) {
      throw new AuthError("Product is outside your business.", 403);
    }
  }
}

async function callCommit(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  fn: string,
  args: Record<string, unknown>,
) {
  const { data, error } = await admin.rpc(fn, args);
  if (error) {
    const message = error.message || "commit_failed";
    if (error.code === "PGRST202" || /could not find the function/i.test(message) || /schema cache/i.test(message)) {
      throw new AuthError(['commit_safe_purchase_return','bridge_commit_purchase_return'].includes(fn)?"Apply migration 074 before reversing a purchase.":"Apply migration 019 before posting this operation.", 503);
    }
    if (error.code === "23505" || /duplicate/i.test(message)) {
      throw new AuthError("Duplicate document already posted.", 409);
    }
    if (/return_credit_review_required/.test(message))throw new AuthError('The return amount differs from the saved invoice credit. Discounts or charges require a reviewed debit note; nothing was reversed.',409);
    if (/return_exceeds_remaining/.test(message))throw new AuthError('Return quantity exceeds the remaining quantity on this purchase.',409);
    if (/return_active_obligations/.test(message))throw new AuthError('Resolve customer allocations or open production work before returning this product.',409);
    if (/return_identity_mismatch|return_location_mismatch/.test(message))throw new AuthError('The supplier, branch or location no longer matches this purchase. Reload before confirming.',409);
    if (/return_exceeds_sale/i.test(message)) {
      throw new AuthError("Return quantity exceeds the original sale.", 409);
    }
    if (/no_in_production_stock/i.test(message)) {
      throw new AuthError("No in-production stock available to receive.", 400);
    }
    throw new Error(message);
  }
  return (data || {}) as Record<string, unknown>;
}

const ACCOUNTING_ENTITY: Partial<Record<OperationalMutationRequest["operation"], AccountingLocalEntityType>> = {
  sale: "sales_invoice",
  purchase_inward: "purchase_entry",
  sales_return: "sales_return",
  purchase_return: "purchase_return",
};

async function enqueueVerifiedAccounting(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  operation: OperationalMutationRequest["operation"],
  result: Record<string, unknown>,
  idempotencyKey: string,
) {
  if (actor.isDemo) return;
  const entityType = ACCOUNTING_ENTITY[operation];
  const entityId = String(result.saleId || result.purchaseId || result.returnId || "");
  if (!entityType || !entityId) return;
  try {
    const payloadSnapshot = await deriveAccountingSnapshot(admin, actor.businessGroupId, entityType, entityId);
    if (!payloadSnapshot) return;
    await AccountingService.enqueueAfterOperationalSuccess({
      businessId: actor.businessId,
      entityType,
      entityId,
      payloadSnapshot,
    });
  } catch (error) {
    // The posted operation stays committed. Accounting can be retried from the source row.
    await noteIntegrationFailure({ actor, idempotencyKey, entityType, entityId, error });
  }
}

export async function executeOperationalMutation(input: OperationalMutationRequest) {
  const actor = await requireOperationalActor({ write: true });
  assertOperationRole(actor.role, input.operation);
  assertSameBusiness(actor, input.claimedBusinessId);

  const requestHash = hashPayload(input.payload);
  const returnEvent=createHash("md5").update(`${actor.businessId}:purchase_return:${input.idempotencyKey}`).digest("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/,"$1-$2-$3-$4-$5");
  if(input.operation==="purchase_return"){
    const prior=await createSupabaseAdminClient().from("bridge_return_commands").select("request_hash,result").eq("business_id",actor.businessId).eq("event_id",returnEvent).maybeSingle();
    if(prior.error)throw new AuthError("Apply migration 074 before posting purchase returns.",503);
    if(prior.data){if(prior.data.request_hash!==requestHash)throw new AuthError("This return operation was already used with different details.",409);return {ok:true,duplicate:true,result:prior.data.result,actor};}
  }
  const idem = await beginIdempotency({
    businessId: actor.businessId,
    operation: input.operation,
    idempotencyKey: input.idempotencyKey,
    requestHash,
  });
  if (idem.replay) {
    await noteCommittedMutation(actor, input.operation, input.idempotencyKey, idem.snapshot);
    return { ok: true, duplicate: true, result: idem.snapshot, actor };
  }

  const admin = createSupabaseAdminClient();
  try {
    let result: Record<string, unknown>;
    switch (input.operation) {
      case "godown_transfer":
        result = await mutateGodownTransfer(admin, actor, input.payload);
        break;
      case "sale":
        result = await mutateSale(admin, actor, input.payload);
        break;
      case "purchase_inward":
        result = await mutatePurchaseInward(admin, actor, input.payload);
        break;
      case "job_issue":
        result = await mutateJobIssue(admin, actor, input.payload);
        break;
      case "job_receive":
        result = await mutateJobReceive(admin, actor, input.payload);
        break;
      case "purchase_return":
        result = await mutatePurchaseReturn(admin, actor, input.payload, returnEvent, requestHash);
        break;
      case "sales_return":
        result = await mutateSalesReturn(admin, actor, input.payload);
        break;
      default:
        throw new AuthError(`Unsupported operation: ${input.operation}`, 400);
    }

    await commitIdempotency({
      businessId: actor.businessId,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey,
      snapshot: result,
    });
    await enqueueVerifiedAccounting(admin, actor, input.operation, result, input.idempotencyKey);
    await noteCommittedMutation(actor, input.operation, input.idempotencyKey, result);
    return { ok: true, duplicate: false, result, actor };
  } catch (error) {
    const message = error instanceof Error ? error.message : "mutation_failed";
    await failIdempotency({
      businessId: actor.businessId,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey,
      errorMessage: message,
    });
    await logOperationalFailure({
      businessId: actor.businessId,
      operation: input.operation,
      idempotencyKey: input.idempotencyKey,
      actorUserId: actor.userId,
      errorCategory: message.includes("insufficient") ? "insufficient_stock" : "mutation_error",
      message,
    });
    await noteFailedMutation(actor, input.operation, input.idempotencyKey, message);
    throw error;
  }
}

async function mutateGodownTransfer(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
) {
  const productId = String(payload.product_id || "");
  const fromLocationId = String(payload.from_location_id || "");
  const toLocationId = String(payload.to_location_id || "");
  const companyEntityId = String(payload.company_entity_id || "");
  const quantity = Number(payload.quantity || 0);
  if (!productId || !fromLocationId || !toLocationId || !companyEntityId || quantity <= 0) {
    throw new AuthError("Invalid godown transfer payload.", 400);
  }
  await assertEntityOwnedByActor(admin, actor, companyEntityId);
  await assertProductsOwnedByActor(admin, actor, [productId]);
  const { data: identities, error: identityError } = await admin
    .from("inventory_units").select("metadata")
    .eq("product_id", productId).eq("location_id", fromLocationId).gt("quantity", 0);
  if (identityError) throw new AuthError("Could not verify stock identity before transfer.", 503);
  if (identities?.some(row => row.metadata?.productionJob||String(row.metadata?.physicalIdentityVersion)==='1')) {
    throw new AuthError("Use Production → Move stock for these goods so their job, hold and lot identities are preserved.", 409);
  }

  return callCommit(admin, "commit_godown_transfer", {
    p_business_group_id: actor.businessGroupId,
    p_actor: actor.userId,
    p_product_id: productId,
    p_from_location_id: fromLocationId,
    p_to_location_id: toLocationId,
    p_company_entity_id: companyEntityId,
    p_quantity: quantity,
    p_reason: String(payload.reason || "Godown transfer"),
  });
}

async function mutateSale(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
) {
  const lines = Array.isArray(payload.lines) ? payload.lines as Array<Record<string, unknown>> : [];
  if (!lines.length) throw new AuthError("Sale requires lines.", 400);
  const companyEntityId = String(payload.company_entity_id || "");
  const customerName = String(payload.customer_name || "Walk-in customer");
  const invoiceNumber = String(payload.invoice_number || `SALE-${Date.now()}`);
  const saleDate = String(payload.sale_date || new Date().toISOString().slice(0, 10));
  const total = Number(payload.total || 0);
  await assertEntityOwnedByActor(admin, actor, companyEntityId);
  await assertProductsOwnedByActor(
    admin,
    actor,
    lines.map((line) => String(line.product_id || "")),
  );

  const normalized = lines.map((line) => {
    const productId = String(line.product_id || "");
    const quantity = Number(line.quantity || 0);
    const locationId = String(line.location_id || payload.default_location_id || "");
    if (!productId || quantity <= 0 || !locationId || !companyEntityId) {
      throw new AuthError("Invalid sale line.", 400);
    }
    return {
      product_id: productId,
      quantity,
      location_id: locationId,
      rate: Number(line.rate || line.selling_price || 0),
      discount: Number(line.discount || 0),
      line_total: Number(line.line_total || 0),
    };
  });

  return callCommit(admin, "commit_sale", {
    p_business_group_id: actor.businessGroupId,
    p_actor: actor.userId,
    p_company_entity_id: companyEntityId,
    p_customer_name: customerName,
    p_invoice_number: invoiceNumber,
    p_sale_date: saleDate,
    p_total: total,
    p_is_demo: actor.isDemo,
    p_lines: normalized,
  });
}

async function mutatePurchaseInward(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
) {
  const source=payload.ocr_payload as {document_id?:string}|undefined;
  if(source?.document_id){const {assertDurableInvoiceSource}=await import('../invoice-source-guard');await assertDurableInvoiceSource(actor,{documentId:source.document_id});}
  const companyEntityId = String(payload.company_entity_id || "");
  const supplierId = String(payload.supplier_id || "");
  const invoiceNumber = String(payload.invoice_number || "");
  const lines = Array.isArray(payload.lines)
    ? (payload.lines as Array<Record<string, unknown>>)
    : payload.product_id
      ? [{
          product_id: payload.product_id,
          location_id: payload.location_id,
          quantity: payload.quantity,
          rate: payload.rate,
          sku: payload.sku,
          barcode: payload.barcode,
          unit: payload.unit,
          hsn_code: payload.hsn_code,
          gst_rate: payload.gst_rate,
          line_total: payload.line_total,
          raw_description: payload.raw_description,
          internal_code: payload.internal_code,
          item_master_id: payload.item_master_id,
        }]
      : [];

  if (!companyEntityId || !lines.length) {
    throw new AuthError("Invalid purchase inward payload.", 400);
  }
  await assertEntityOwnedByActor(admin, actor, companyEntityId);
  await assertProductsOwnedByActor(
    admin,
    actor,
    lines.map((line) => String(line.product_id || "")),
  );

  for (const line of lines) {
    const productId = String(line.product_id || "");
    const locationId = String(line.location_id || payload.location_id || "");
    const quantity = Number(line.quantity || 0);
    if (!productId || !locationId || quantity <= 0) {
      throw new AuthError("Invalid purchase line.", 400);
    }
  }

  const computedTotal = lines.reduce((sum, line) => {
    const qty = Number(line.quantity || 0);
    const rate = Number(line.rate || 0);
    return sum + (Number(line.line_total) || qty * rate);
  }, 0);

  return callCommit(admin, "commit_purchase_inward", {
    p_business_group_id: actor.businessGroupId,
    p_actor: actor.userId,
    p_company_entity_id: companyEntityId,
    p_supplier_id: supplierId || null,
    p_invoice_number: invoiceNumber || null,
    p_invoice_date: String(payload.invoice_date || new Date().toISOString().slice(0, 10)),
    p_subtotal: Number(payload.subtotal || computedTotal),
    p_tax_total: Number(payload.tax_total || 0),
    p_total: Number(payload.total || computedTotal),
    p_is_demo: actor.isDemo,
    p_lines: lines.map((line) => ({
      product_id: String(line.product_id || ""),
      location_id: String(line.location_id || payload.location_id || ""),
      quantity: Number(line.quantity || 0),
      rate: Number(line.rate || 0),
      sku: line.sku ? String(line.sku) : null,
      barcode: line.barcode ? String(line.barcode) : null,
      unit: String(line.unit || "pcs"),
      hsn_code: line.hsn_code ? String(line.hsn_code) : null,
      gst_rate: line.gst_rate == null ? null : Number(line.gst_rate),
      line_total: Number(line.line_total || Number(line.quantity || 0) * Number(line.rate || 0)),
      raw_description: line.raw_description ? String(line.raw_description) : null,
      internal_code: line.internal_code ? String(line.internal_code) : null,
      item_master_id: line.item_master_id ? String(line.item_master_id) : null,
    })),
  });
}

async function mutateJobIssue(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
) {
  const productId = String(payload.product_id || "");
  const fromLocationId = String(payload.from_location_id || "");
  const toLocationId = String(payload.to_location_id || fromLocationId);
  const companyEntityId = String(payload.company_entity_id || "");
  const quantity = Number(payload.quantity || 0);
  if (!productId || !fromLocationId || !companyEntityId || quantity <= 0) {
    throw new AuthError("Invalid job issue payload.", 400);
  }
  await assertEntityOwnedByActor(admin, actor, companyEntityId);
  await assertProductsOwnedByActor(admin, actor, [productId]);

  return callCommit(admin, "commit_job_issue", {
    p_business_group_id: actor.businessGroupId,
    p_actor: actor.userId,
    p_product_id: productId,
    p_from_location_id: fromLocationId,
    p_to_location_id: toLocationId,
    p_company_entity_id: companyEntityId,
    p_quantity: quantity,
    p_stage: String(payload.stage || "embroidery"),
    p_party_id: payload.party_id ? String(payload.party_id) : null,
    p_slip_number: String(payload.slip_number || `JIS-${Date.now()}`),
    p_instructions: payload.instructions ? String(payload.instructions) : "Work as instructed.",
    p_expected_return_date: payload.expected_return_date ? String(payload.expected_return_date) : null,
    p_reason: String(payload.reason || "Job issue"),
    p_sku: payload.sku ? String(payload.sku) : null,
    p_barcode: payload.barcode ? String(payload.barcode) : null,
    p_rate: payload.rate == null ? null : Number(payload.rate),
  });
}

async function mutateJobReceive(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
) {
  const productId = String(payload.product_id || "");
  const locationId = String(payload.received_location_id || "");
  const companyEntityId = String(payload.company_entity_id || "");
  const quantity = Number(payload.quantity_received || 0);
  const jobId = payload.job_id ? String(payload.job_id) : null;
  if (!productId || !locationId || !companyEntityId || quantity <= 0) {
    throw new AuthError("Invalid job receive payload.", 400);
  }
  await assertEntityOwnedByActor(admin, actor, companyEntityId);
  await assertProductsOwnedByActor(admin, actor, [productId]);

  return callCommit(admin, "commit_job_receive", {
    p_business_group_id: actor.businessGroupId,
    p_actor: actor.userId,
    p_product_id: productId,
    p_received_location_id: locationId,
    p_from_location_id: payload.from_location_id ? String(payload.from_location_id) : null,
    p_company_entity_id: companyEntityId,
    p_quantity: quantity,
    p_job_id: jobId,
    p_received_date: String(payload.received_date || new Date().toISOString().slice(0, 10)),
    p_quantity_rejected: Number(payload.quantity_rejected || 0),
    p_quality_status: String(payload.quality_status || "needs_review"),
    p_karigar_quoted_rate: Number(payload.karigar_quoted_rate || 0),
    p_owner_agreed_rate: Number(payload.owner_agreed_rate || payload.agreed_rate || 0),
    p_notes: payload.notes ? String(payload.notes) : null,
  });
}

async function mutatePurchaseReturn(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
  eventId:string,
  requestHash:string,
) {
  const productId = String(payload.product_id || "");
  const locationId = String(payload.location_id || "");
  const companyEntityId = String(payload.company_entity_id || "");
  const quantity = Number(payload.quantity || 0);
  const purchaseEntryId = String(payload.purchase_entry_id || "");
  if (!productId || !locationId || !companyEntityId || quantity <= 0 || !purchaseEntryId) {
    throw new AuthError("Invalid purchase return payload.", 400);
  }
  await assertEntityOwnedByActor(admin, actor, companyEntityId);
  await assertProductsOwnedByActor(admin, actor, [productId]);

  return callCommit(admin, "bridge_commit_purchase_return", {
    p_business: actor.businessId,
    p_event:eventId,
    p_request_hash:requestHash,
    p_accounting_date: String(payload.accounting_date || new Date().toISOString().slice(0,10)),
    p_business_group_id: actor.businessGroupId,
    p_actor: actor.userId,
    p_product_id: productId,
    p_location_id: locationId,
    p_company_entity_id: companyEntityId,
    p_quantity: quantity,
    p_purchase_entry_id: purchaseEntryId,
    p_supplier_id: payload.supplier_id ? String(payload.supplier_id) : null,
    p_reason: String(payload.reason || "Purchase return"),
    p_total_amount: Number(payload.total_amount || 0),
    p_is_demo: actor.isDemo,
  });
}

async function mutateSalesReturn(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
) {
  const productId = String(payload.product_id || "");
  const locationId = String(payload.location_id || "");
  const companyEntityId = String(payload.company_entity_id || "");
  const quantity = Number(payload.quantity || 0);
  const saleId = String(payload.sale_id || "");
  if (!productId || !locationId || !companyEntityId || quantity <= 0 || !saleId) {
    throw new AuthError("Invalid sales return payload.", 400);
  }
  await assertEntityOwnedByActor(admin, actor, companyEntityId);
  await assertProductsOwnedByActor(admin, actor, [productId]);

  const linkedVisit = await admin.from("sales_visits").select("id")
    .eq("business_id", actor.businessId).eq("sale_id", saleId).limit(1);
  if (linkedVisit.error) throw new AuthError("Could not verify the original sale. Try again.", 503);
  if (linkedVisit.data?.length) {
    throw new AuthError("Open Customer return from the original sale so its credit, refund and Tally posting stay together.", 409);
  }

  return callCommit(admin, "commit_sales_return", {
    p_business_group_id: actor.businessGroupId,
    p_actor: actor.userId,
    p_product_id: productId,
    p_location_id: locationId,
    p_company_entity_id: companyEntityId,
    p_quantity: quantity,
    p_sale_id: saleId,
    p_reason: String(payload.reason || "Sales return"),
    p_condition: String(payload.condition || "resellable"),
    p_refund_amount: Number(payload.refund_amount || 0),
    p_is_demo: actor.isDemo,
  });
}
