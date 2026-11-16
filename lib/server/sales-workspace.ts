import {saleableUnit} from "@/lib/threadflo/retail-workflow";
import { AuthError } from "./auth";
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
import { customerMobile } from "@/lib/threadflo/customer-details";

export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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
  const db = salesDatabase();
  const { data, error } = await db
    .from("company_entities")
    .select("id")
    .eq("business_group_id", actor.businessGroupId);
  if (error) throw new AuthError("Could not verify location access", 503);
  if (adminRole(actor.role)) return (data || []).map((e) => e.id as string);
  const { data: grants, error: grantError } = await db
    .from("entity_access")
    .select("company_entity_id,permissions")
    .eq("user_id", actor.userId);
  if (grantError) throw new AuthError("Could not verify location access", 503);
  return (data || [])
    .filter((e) =>
      grants?.some(
        (g) =>
          g.company_entity_id === e.id &&
          g.permissions?.view === true &&
          g.permissions?.sales_entry !== false &&
          g.permissions?.browse_sale_products !== false,
      ),
    )
    .map((e) => e.id as string);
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
  return data;
}
export async function visitDetails(actor: OperationalActor, id: string) {
  const row = await requireVisit(actor, id),
    db = salesDatabase();
  const [receipts, lines, events, credits] = await Promise.all([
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
  ]);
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
    receipts: receipts.data,
    lines: (lines.data || []).map((l) => ({
      ...l,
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
  // Check committed event before mutable stock/pricing checks on an ambiguous retry.
  const { data: committed, error: eventError } = await db
    .from("sales_visit_events")
    .select("visit_id,business_id,request_hash")
    .eq("id", eventId)
    .maybeSingle();
  if (eventError)
    throw new AuthError(
      "Sales workspace unavailable. Apply migration 027 first.",
      503,
    );
  if (committed) {
    if (committed.business_id !== actor.businessId || committed.visit_id !== id)
      throw new AuthError("Operation identity belongs to another visit", 409);
    if (committed.request_hash && committed.request_hash !== requestHash)
      throw new AuthError("Operation identity reused with changed inputs", 409);
    return visitDetails(actor, id);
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
    if (
      Number(original.total) -
        Number(original.returned) -
        Number(original.paid) >
      0
    )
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
      value += cash((Number(line.total) * l.quantity) / Number(line.quantity));
    }
    if (!seen.size || value <= 0)
      throw new AuthError("Select the return quantities", 400);
    const total = visitTotals(v).net;
    if (value > total && !["Store credit", "Refund"].includes(x.residual || ""))
      throw new AuthError(
        "Replacement costs less than the return. Choose an authorised residual credit/refund resolution before confirming.",
        409,
      );
    const checked = structuredClone(v);
    checked.document.h.exchange_preview_credit = Math.min(value, total);
    const prepared = await salesCommand(
      actor,
      { ...body, action: "confirm", document: checked },
      true,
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
      p_document: v,
      p_payload: {
        ...prepared.p_payload,
        requestHash,
        sourceId: original.id,
        sourceRevision: original.revision,
        returnPayload: returnPrepared.p_payload,
      },
    });
    if (error) throw new AuthError(error.message, 409);
    return visitDetails(actor, id);
  }
  if (["save", "confirm", "no_purchase", "discard"].includes(action)) {
    const visit = body.document!;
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
    const current=await db.from('sales_visits').select('id,customer_id,company_entity_id,location_id,document').eq('business_id',actor.businessId).eq('id',id).maybeSingle();
    if(current.error)throw new AuthError('Could not verify the current visit.',503);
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
      if (visit.document.h.party) {
      const customer = await db.from("customers").select("id,name,phone")
        .eq("id", String(visit.document.h.party))
        .eq("business_group_id", actor.businessGroupId).maybeSingle();
      if (customer.error) throw new AuthError("Could not verify customer details. Retry checkout.", 503);
      if (!customer.data || !String(customer.data.name || "").trim() || !customerMobile(customer.data.phone))
        throw new AuthError("Choose a customer with a name and valid mobile number before checkout.", 400);
      if (customerMobile(customer.data.phone) !== customerMobile(visit.document.h.mobile))
        throw new AuthError("Customer mobile changed. Select the customer again before checkout.", 409);
      }
      const lines = visit.document.lines,
        productIds = Array.from(
          new Set(lines.map((l) => l.pid).filter(Boolean)),
        );
      if (
        new Set(lines.map((l) => l.id)).size !== lines.length ||
        lines.some((l) => !UUID.test(l.id))
      )
        throw new AuthError("Invalid sale line identity", 400);
      const [products, stock, purchaseTaxes, saleTaxes] = await Promise.all([
        db
          .from("products")
          .select("*")
          .eq("business_group_id", actor.businessGroupId)
          .in("id", productIds),
        db
          .from("inventory_units")
          .select("*")
          .eq("location_id", loc)
          .in("product_id", productIds),
        db
          .from("purchase_line_items")
          .select(
            "product_id,gst_rate,purchase_entries!inner(business_group_id)",
          )
          .eq("purchase_entries.business_group_id", actor.businessGroupId)
          .in("product_id", productIds),
        db
          .from("sale_line_items")
          .select("product_id,gst_rate,sale_entries!inner(business_group_id)")
          .eq("sale_entries.business_group_id", actor.businessGroupId)
          .in("product_id", productIds),
      ]);
      if (
        products.error ||
        stock.error ||
        purchaseTaxes.error ||
        saleTaxes.error
      )
        throw new AuthError("Could not validate stock and pricing", 503);
      const masterIds =
        products.data?.map((p) => p.item_master_id).filter(Boolean) || [];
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
        if (!line.pid) {
          if (!adminRole(actor.role) || !line.custom)
            throw new AuthError("Custom orders require a manager", 403);
        } else if (!product)
          throw new AuthError("Product is outside this business", 403);
        const units =
          stock.data?.filter(
            (u) =>
              u.product_id === line.pid &&
              saleableUnit(u),
          ) || [];
        if (
          line.pid &&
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
        if (Number(visit.document.h.retail_workflow_version)===1 && line.pid) {
          const selected=units.find(u=>u.id===line.stockId);
          if(!selected || Number(line.qty)>Number(selected.quantity)) throw new AuthError(`${line.name}: select its exact available piece or lot.`,409);
          if(String(selected.metadata?.physicalIdentityVersion)==='1' && (Number(line.qty)!==1 || selected.barcode!==line.stockBarcode || Number(selected.metadata?.pieceRevision||0)!==Number(line.stockRevision))) throw new AuthError(`${line.name}: this piece changed. Select it again.`,409);
          if(selected.metadata?.pieceColour && selected.metadata.pieceColour!==line.pieceColour)throw new AuthError(`${line.name}: its recorded colour changed. Reload this piece.`,409);
          if(lines.filter(l=>l.stockId===line.stockId).reduce((n,l)=>n+number(l.qty),0)>Number(selected.quantity))throw new AuthError('The same piece or lot is allocated more than once.',409);
        }
        const master = masters.data?.find((m) => m.id === product?.item_master_id);
        // Historical rates are provisional evidence, not a statutory tax master.
        // In particular, never turn a missing rate into taxable GST 0%.
        const configuredTax =
          purchaseTaxes.data?.find(
            (l) => l.product_id === line.pid && l.gst_rate != null,
          )?.gst_rate ??
          saleTaxes.data?.find(
            (l) => l.product_id === line.pid && l.gst_rate != null,
          )?.gst_rate ??
          null;
        // Different historical rates can span a law change; neither an old
        // purchase nor an old sale overrides the current legal classification.
        const recordedRates = [
          ...(purchaseTaxes.data || []),
          ...(saleTaxes.data || []),
        ]
          .filter((r) => r.product_id === line.pid && r.gst_rate != null)
          .map((r) => Number(r.gst_rate));
        if (line.pid && recordedRates.some((r) => !Number.isFinite(r) || r < 0 || r > 100))
          throw new AuthError(
            `${line.name}: invalid recorded GST rate. Review Item Master tax classification.`,
            409,
          );
        if (line.pid && new Set(recordedRates).size > 1)
          throw new AuthError(
            `${line.name}: historical GST rates differ. Review the current effective HSN/GST before issuing.`,
            409,
          );
        const masterHsn = String(master?.hsn_sac || "").trim();
        if (line.pid && masterHsn && String(line.hsn || "").trim() !== masterHsn)
          throw new AuthError(
            `${line.name}: Item Master HSN changed. Reload the item before confirming.`,
            409,
          );
        // Staging-only Rule 46/zero-rate guard. Do not enable for merchants
        // until HSN/SAC masters, verified exemptions and document types are set.
        // The unconditional missing-rate check below still applies everywhere.
        if (process.env.THREADFLO_STRICT_GST_VALIDATION === "1") {
          const hsn = String(line.hsn || masterHsn || "").trim();
          if (!/^[0-9]{4,8}$/.test(hsn))
            throw new AuthError(
              `${line.name}: review its HSN/SAC before issuing a tax invoice.`,
              409,
            );
          if (Number(line.gst) === 0 && line.zeroRateBasis !== "exempt" &&
              line.zeroRateBasis !== "nil_rated" && line.zeroRateBasis !== "zero_rated")
            throw new AuthError(
              `${line.name}: 0% GST needs an approved exemption or zero-rate basis.`,
              409,
            );
        }
        if (line.pid && (configuredTax === null || configuredTax === undefined))
          throw new AuthError(
            `${line.name}: GST rate is missing. Review the HSN and tax rate in Item Master before issuing an invoice.`,
            409,
          );
        if (line.pid && (line.gst === null || line.gst === undefined || line.gst === ""))
          throw new AuthError(
            `${line.name}: select the reviewed GST rate before confirming.`,
            409,
          );
        if (line.pid && (!Number.isFinite(Number(configuredTax)) || number(line.gst) !== number(configuredTax)))
          throw new AuthError(
            `${line.name}: configured tax changed. Reload the product before confirming.`,
            409,
          );
        const wholesale = visit.document.h.sale_type === "Wholesale";
        const wholesaleRate = master?.wholesale_rate ?? product?.wholesale_rate;
        const standard = (wholesale ? wholesaleRate : null) ??
          masters.data?.find((m) => m.id === product?.item_master_id)
            ?.gst_inclusive_retail_rate ??
          units.find((u) => u.selling_price != null)?.selling_price ??
          product?.metadata?.gst_inclusive_retail_rate ??
          product?.price;
        if (
          !adminRole(actor.role) &&
          ((wholesale && wholesaleRate == null) || standard == null ||
            cash(standard) !== cash(line.rate) ||
            number(line.disc) > 0 ||
            number(visit.document.h.discount_ch) > 0 ||
            number(line.serviceCharge) > 0)
        )
          throw new AuthError(
            "A manager must approve this price or discount override.",
            403,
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
      if (visit.document.h.reverse)
        throw new AuthError(
          "Reverse charge is not supported by retail sales",
          400,
        );
      const t = visitTotals(visit);
      if (!Number.isFinite(t.net) || t.net < 0)
        throw new AuthError("Invalid sale total", 400);
      let creditAmount = 0;
      payload.creditIds = [];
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
        creditAmount = number(visit.document.h.exchange_preview_credit);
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
      let assigned = 0;
      const goods = t.lines.reduce(
        (sum, l) => sum + l.amount + number(l.serviceCharge),
        0,
      );
      financial = {
        ...t,
        lines: t.lines.map((l, index) => {
          const settledAmount =
            index === t.lines.length - 1
              ? cash(t.net - assigned)
              : cash(
                  (t.net * (l.amount + number(l.serviceCharge))) / (goods || 1),
                );
          assigned = cash(assigned + settledAmount);
          return { ...l, settledAmount };
        }),
      };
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
    // Never trust a client-provided capability flag.
    payload.allowReadinessOverride = false;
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
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>new Date().toISOString().slice(0,10)||date<String(record.document.document.h.date)) throw new AuthError("Choose an accounting date on or after the invoice and no later than today",400);
      if (date<new Date().toISOString().slice(0,10)&&!["owner","admin"].includes(actor.role))throw new AuthError("An owner or admin must authorise a backdated entry",403);
    }
    if (action === "payment") {
      const amounts = payload.payments as SalesVisit["payments"];
      if (
        !Array.isArray(amounts) ||
        !amounts.length ||
        amounts.some((p) => !Number.isFinite(p.amount) || p.amount < 0)
      )
        throw new AuthError("Enter valid receipts", 400);
      payload.payments = paymentAllocation(
        amounts,
        cash(record.total - record.returned - record.paid),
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
    p_action: action,
    p_document: body.document || {},
    p_payload: payload,
    p_financial: financial,
    p_demo: actor.isDemo,
  };
  if (prepareOnly) return parameters;
  const { error } = await db.rpc("sales_visit_command", parameters);
  if (error) {
    const msg = error.message;
    throw new AuthError(
      /revision_conflict/.test(msg)
        ? "Another operator changed this visit. Reload the saved version before continuing."
        : /PGRST202|schema cache|function.*does not exist/.test(msg)
          ? "Apply migration 027 before using Sales v3."
          : /insufficient_stock/.test(msg)
            ? "Stock changed before confirmation. Your draft is retained."
            : msg,
      409,
    );
  }
  return visitDetails(actor, id);
}
