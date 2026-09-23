/**
 * Server-side operational mutations.
 * Client submits authorized requests; service role writes atomically where RPCs exist.
 * Demo businesses never enqueue live accounting.
 */
import { AuthError } from "@/lib/server/auth";
import {
  beginIdempotency,
  commitIdempotency,
  failIdempotency,
  hashPayload,
  logOperationalFailure,
  requireOperationalActor,
  type OperationalActor,
} from "@/lib/server/operational/authz";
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

async function applyStockDelta(admin: ReturnType<typeof createSupabaseAdminClient>, args: {
  productId: string;
  locationId: string;
  companyEntityId: string;
  delta: number;
  allowedStatuses: string[];
  targetStatus?: string | null;
  targetLocationId?: string | null;
  sku?: string | null;
  barcode?: string | null;
  costPrice?: number | null;
}) {
  const { data, error } = await admin.rpc("apply_stock_delta", {
    p_product_id: args.productId,
    p_location_id: args.locationId,
    p_company_entity_id: args.companyEntityId,
    p_delta: args.delta,
    p_allowed_statuses: args.allowedStatuses,
    p_target_status: args.targetStatus ?? null,
    p_target_location_id: args.targetLocationId ?? null,
    p_sku: args.sku ?? null,
    p_barcode: args.barcode ?? null,
    p_cost_price: args.costPrice ?? null,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function executeOperationalMutation(input: OperationalMutationRequest) {
  const actor = await requireOperationalActor({ write: true });
  assertSameBusiness(actor, input.claimedBusinessId);

  const requestHash = hashPayload(input.payload);
  const idem = await beginIdempotency({
    businessId: actor.businessId,
    operation: input.operation,
    idempotencyKey: input.idempotencyKey,
    requestHash,
  });
  if (idem.replay) {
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
        result = await mutatePurchaseReturn(admin, actor, input.payload);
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

  // Two-step transfer avoids full-unit move qty=0 bug in apply_stock_delta.
  await applyStockDelta(admin, {
    productId,
    locationId: fromLocationId,
    companyEntityId,
    delta: -quantity,
    allowedStatuses: ["in_stock", "reserved", "in_production"],
    targetStatus: "sold",
  });
  await applyStockDelta(admin, {
    productId,
    locationId: toLocationId,
    companyEntityId,
    delta: quantity,
    allowedStatuses: ["in_stock"],
    targetStatus: "in_stock",
  });

  const { data: movement, error } = await admin
    .from("inventory_movements")
    .insert({
      business_group_id: actor.businessGroupId,
      product_id: productId,
      from_location_id: fromLocationId,
      to_location_id: toLocationId,
      to_entity_id: companyEntityId,
      movement_type: "transfer",
      quantity,
      reason: String(payload.reason || "Godown transfer"),
      authorized_by: actor.userId,
      created_by: actor.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await admin.from("products").update({ current_location_id: toLocationId, updated_at: new Date().toISOString() }).eq("id", productId);

  return { movementId: movement.id, productId, quantity };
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

  for (const line of lines) {
    const productId = String(line.product_id || "");
    const quantity = Number(line.quantity || 0);
    const locationId = String(line.location_id || payload.default_location_id || "");
    if (!productId || quantity <= 0 || !locationId || !companyEntityId) {
      throw new AuthError("Invalid sale line.", 400);
    }
    await applyStockDelta(admin, {
      productId,
      locationId,
      companyEntityId,
      delta: -quantity,
      allowedStatuses: ["in_stock", "reserved"],
      targetStatus: "sold",
    });
  }

  const { data: sale, error } = await admin
    .from("sale_entries")
    .insert({
      business_group_id: actor.businessGroupId,
      company_entity_id: companyEntityId,
      invoice_number: invoiceNumber,
      sale_date: saleDate,
      total,
      status: "confirmed",
      customer_name: customerName,
      created_by: actor.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  for (const line of lines) {
    await admin.from("sale_line_items").insert({
      sale_entry_id: sale.id,
      product_id: String(line.product_id),
      quantity: Number(line.quantity),
      selling_price: Number(line.rate || line.selling_price || 0),
      discount: Number(line.discount || 0),
      line_total: Number(line.line_total || 0),
    });
    await admin.from("inventory_movements").insert({
      business_group_id: actor.businessGroupId,
      product_id: String(line.product_id),
      from_location_id: String(line.location_id || payload.default_location_id || null),
      movement_type: "sale",
      quantity: Number(line.quantity),
      reason: `Sale ${invoiceNumber}`,
      related_entity_type: "sale_entry",
      related_entity_id: sale.id,
      authorized_by: actor.userId,
      created_by: actor.userId,
    });
  }

  if (!actor.isDemo) {
    await admin.from("accounting_transactions").insert({
      business_group_id: actor.businessGroupId,
      company_entity_id: companyEntityId,
      transaction_type: "sale",
      related_entity_type: "sale_entry",
      related_entity_id: sale.id,
      transaction_date: saleDate,
      amount: total,
      export_status: "not_exported",
    });
  }

  return { saleId: sale.id, invoiceNumber, accountingBlocked: actor.isDemo };
}

async function mutatePurchaseInward(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
) {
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

  const { data: purchase, error } = await admin
    .from("purchase_entries")
    .insert({
      business_group_id: actor.businessGroupId,
      company_entity_id: companyEntityId,
      supplier_id: supplierId || null,
      invoice_number: invoiceNumber || null,
      invoice_date: String(payload.invoice_date || new Date().toISOString().slice(0, 10)),
      status: "confirmed",
      subtotal: Number(payload.subtotal || computedTotal),
      tax_total: Number(payload.tax_total || 0),
      total: Number(payload.total || computedTotal),
      created_by: actor.userId,
    })
    .select("id")
    .single();
  if (error) {
    if (error.message.toLowerCase().includes("duplicate") || error.code === "23505") {
      throw new AuthError("Duplicate purchase: supplier invoice already posted.", 409);
    }
    throw new Error(error.message);
  }

  const lineIds: string[] = [];
  for (const line of lines) {
    const productId = String(line.product_id || "");
    const locationId = String(line.location_id || payload.location_id || "");
    const quantity = Number(line.quantity || 0);
    const rate = Number(line.rate || 0);

    const { data: lineRow, error: lineError } = await admin
      .from("purchase_line_items")
      .insert({
        purchase_entry_id: purchase.id,
        product_id: productId,
        raw_description: line.raw_description ? String(line.raw_description) : null,
        internal_code: line.internal_code ? String(line.internal_code) : null,
        quantity,
        unit: String(line.unit || "pcs"),
        rate,
        hsn_code: line.hsn_code ? String(line.hsn_code) : null,
        gst_rate: line.gst_rate == null ? null : Number(line.gst_rate),
        line_total: Number(line.line_total || quantity * rate),
        metadata: {
          location_id: locationId,
          item_master_id: line.item_master_id ? String(line.item_master_id) : null,
        },
      })
      .select("id")
      .single();
    if (lineError) throw new Error(lineError.message);
    if (lineRow?.id) lineIds.push(lineRow.id);

    await applyStockDelta(admin, {
      productId,
      locationId,
      companyEntityId,
      delta: quantity,
      allowedStatuses: ["in_stock"],
      targetStatus: "in_stock",
      sku: line.sku ? String(line.sku) : null,
      barcode: line.barcode ? String(line.barcode) : null,
      costPrice: rate,
    });

    await admin.from("inventory_movements").insert({
      business_group_id: actor.businessGroupId,
      product_id: productId,
      to_entity_id: companyEntityId,
      to_location_id: locationId,
      movement_type: "inward",
      quantity,
      reason: `Purchase ${invoiceNumber || purchase.id}`,
      related_entity_type: "purchase_entry",
      related_entity_id: purchase.id,
      authorized_by: actor.userId,
      created_by: actor.userId,
    });
  }

  if (!actor.isDemo) {
    await admin.from("accounting_transactions").insert({
      business_group_id: actor.businessGroupId,
      company_entity_id: companyEntityId,
      transaction_type: "purchase",
      related_entity_type: "purchase_entry",
      related_entity_id: purchase.id,
      transaction_date: String(payload.invoice_date || new Date().toISOString().slice(0, 10)),
      amount: Number(payload.total || computedTotal),
      export_status: "not_exported",
    });
  }

  return {
    purchaseId: purchase.id,
    lineIds,
    lineCount: lines.length,
    productId: String(lines[0].product_id),
    quantity: lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0),
    accountingBlocked: actor.isDemo,
  };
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

  // Debit source stock, then credit destination as in_production via direct insert.
  // (Positive apply_stock_delta always merges into existing in_stock rows, so it cannot create in_production.)
  await applyStockDelta(admin, {
    productId,
    locationId: fromLocationId,
    companyEntityId,
    delta: -quantity,
    allowedStatuses: ["in_stock", "reserved"],
    targetStatus: "sold",
  });
  const { error: prodUnitErr } = await admin.from("inventory_units").insert({
    product_id: productId,
    company_entity_id: companyEntityId,
    location_id: toLocationId,
    sku: payload.sku ? String(payload.sku) : `job-${productId.slice(0, 8)}`,
    barcode: payload.barcode ? String(payload.barcode) : null,
    quantity,
    status: "in_production",
    cost_price: payload.rate == null ? null : Number(payload.rate),
    metadata: {},
  });
  if (prodUnitErr) throw new Error(prodUnitErr.message);

  const { data: job, error } = await admin
    .from("production_jobs")
    .insert({
      business_group_id: actor.businessGroupId,
      product_id: productId,
      stage: String(payload.stage || "embroidery"),
      assigned_party_id: payload.party_id ? String(payload.party_id) : null,
      status: "sent",
      created_by: actor.userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const { data: slip, error: slipError } = await admin
    .from("job_issue_slips")
    .insert({
      job_id: job.id,
      slip_number: String(payload.slip_number || `JIS-${Date.now()}`),
      issued_to_party_id: payload.party_id ? String(payload.party_id) : null,
      product_id: productId,
      quantity,
      instructions: payload.instructions ? String(payload.instructions) : "Work as instructed.",
      expected_return_date: payload.expected_return_date ? String(payload.expected_return_date) : null,
      issued_by: actor.userId,
      issue_date: new Date().toISOString().slice(0, 10),
    })
    .select("id")
    .single();
  if (slipError) throw new Error(slipError.message);

  await admin.from("inventory_movements").insert({
    business_group_id: actor.businessGroupId,
    product_id: productId,
    from_location_id: fromLocationId,
    to_location_id: toLocationId,
    movement_type: "job_issue",
    quantity,
    reason: String(payload.reason || "Job issue"),
    related_entity_type: "production_job",
    related_entity_id: job.id,
    authorized_by: actor.userId,
    created_by: actor.userId,
  });

  return { jobId: job.id, slipId: slip.id, productId, quantity };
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

  // Consume in_production stock from its actual location (issue may have placed it
  // at a godown different from the product's current_location_id or receive destination).
  const { data: prodUnits } = await admin
    .from("inventory_units")
    .select("id, location_id, quantity, status")
    .eq("product_id", productId)
    .eq("status", "in_production")
    .gt("quantity", 0)
    .order("created_at", { ascending: false })
    .limit(20);
  const preferredFrom = String(payload.from_location_id || "");
  const fromUnit = (prodUnits || []).find((u) => String(u.location_id) === preferredFrom)
    || (prodUnits || [])[0];
  const fromLocationId = String(fromUnit?.location_id || preferredFrom || locationId);
  if (!fromUnit) {
    throw new AuthError("No in-production stock available to receive.", 400);
  }

  await applyStockDelta(admin, {
    productId,
    locationId: fromLocationId,
    companyEntityId,
    delta: -quantity,
    allowedStatuses: ["in_production"],
    targetStatus: "sold",
  });
  await applyStockDelta(admin, {
    productId,
    locationId,
    companyEntityId,
    delta: quantity,
    allowedStatuses: ["in_stock"],
    targetStatus: "in_stock",
    costPrice: payload.agreed_rate == null ? null : Number(payload.agreed_rate),
  });

  const { data: receive, error } = await admin
    .from("job_receive_records")
    .insert({
      job_id: jobId,
      received_by: actor.userId,
      received_date: String(payload.received_date || new Date().toISOString().slice(0, 10)),
      quantity_received: quantity,
      quantity_rejected: Number(payload.quantity_rejected || 0),
      quality_status: String(payload.quality_status || "needs_review"),
      karigar_quoted_rate: Number(payload.karigar_quoted_rate || 0),
      owner_agreed_rate: Number(payload.owner_agreed_rate || 0),
      notes: payload.notes ? String(payload.notes) : null,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await admin.from("inventory_movements").insert({
    business_group_id: actor.businessGroupId,
    product_id: productId,
    to_location_id: locationId,
    movement_type: "job_receive",
    quantity,
    reason: "Job receive",
    related_entity_type: "job_receive_record",
    related_entity_id: receive.id,
    authorized_by: actor.userId,
    created_by: actor.userId,
  });

  return { receiveId: receive.id, productId, quantity };
}

async function mutatePurchaseReturn(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  actor: OperationalActor,
  payload: Record<string, unknown>,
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

  await applyStockDelta(admin, {
    productId,
    locationId,
    companyEntityId,
    delta: -quantity,
    allowedStatuses: ["in_stock", "reserved", "in_production"],
    targetStatus: "returned",
  });

  const { data: ret, error } = await admin
    .from("purchase_returns")
    .insert({
      purchase_entry_id: purchaseEntryId,
      supplier_id: payload.supplier_id ? String(payload.supplier_id) : null,
      reason: String(payload.reason || "Purchase return"),
      status: "posted",
      total_amount: Number(payload.total_amount || 0),
      product_id: productId,
      quantity,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  await admin.from("inventory_movements").insert({
    business_group_id: actor.businessGroupId,
    product_id: productId,
    from_location_id: locationId,
    movement_type: "return",
    quantity,
    reason: String(payload.reason || "Purchase return"),
    related_entity_type: "purchase_return",
    related_entity_id: ret.id,
    authorized_by: actor.userId,
    created_by: actor.userId,
  });

  if (!actor.isDemo) {
    await admin.from("accounting_transactions").insert({
      business_group_id: actor.businessGroupId,
      company_entity_id: companyEntityId,
      transaction_type: "return",
      related_entity_type: "purchase_return",
      related_entity_id: ret.id,
      transaction_date: new Date().toISOString().slice(0, 10),
      amount: Number(payload.total_amount || 0),
      export_status: "not_exported",
    });
  }

  return { returnId: ret.id, productId, quantity, accountingBlocked: actor.isDemo };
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

  await applyStockDelta(admin, {
    productId,
    locationId,
    companyEntityId,
    delta: quantity,
    allowedStatuses: ["in_stock"],
    targetStatus: "in_stock",
  });

  const returnId = crypto.randomUUID();

  await admin.from("inventory_movements").insert({
    business_group_id: actor.businessGroupId,
    product_id: productId,
    to_location_id: locationId,
    movement_type: "return",
    quantity,
    reason: String(payload.reason || "Sales return"),
    related_entity_type: "sales_return",
    related_entity_id: returnId,
    authorized_by: actor.userId,
    created_by: actor.userId,
  });

  if (!actor.isDemo) {
    await admin.from("accounting_transactions").insert({
      business_group_id: actor.businessGroupId,
      company_entity_id: companyEntityId,
      transaction_type: "return",
      related_entity_type: "sales_return",
      related_entity_id: returnId,
      transaction_date: new Date().toISOString().slice(0, 10),
      amount: Number(payload.refund_amount || 0),
      export_status: "not_exported",
      gst_fields: {
        original_sale_id: saleId,
        product_id: productId,
        quantity,
        reason: payload.reason || "Sales return",
      },
    });
  }

  return { returnId, productId, quantity, saleId, accountingBlocked: actor.isDemo };
}
