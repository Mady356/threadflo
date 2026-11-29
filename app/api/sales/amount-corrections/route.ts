import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { salesActor, requireVisit, UUID } from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import { salesFinancialState } from "@/lib/server/sales-finance";
import { originalSalesRecordResponse } from "@/lib/server/share/original-sales-record";
import { goodsAdjustmentDocument } from "@/lib/threadflo/goods-adjustment-document";
import { serviceCreditAdjustment } from "@/lib/threadflo/sales-service-correction";
import { correctionTaxDocument } from "@/lib/server/sales-tax";
import { amountCorrectionPreview } from "@/lib/threadflo/sales-finance";
import { boundedBody } from "@/lib/server/vision-storage";
import { requireOptionalRefundReference } from "@/lib/server/sales-refund-capability";
const headers = { "Cache-Control": "private, no-store" };
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      url = new URL(request.url),
      id = url.searchParams.get("visit") || "",
      operation = url.searchParams.get("operation");
    const source = await requireVisit(actor, id);
    const state = await salesFinancialState(actor, source, true);
    const documentId = url.searchParams.get("document");
    if (documentId !== null) {
      const entry = state?.adjustments.find(row => row.id === documentId);
      const credit = serviceCreditAdjustment(source.document.document.lines, entry);
      const h = source.document.document.h;
      if (!UUID.test(documentId) || !source.sale_id || source.status !== "confirmed" || !h.issued_invoice_number)
        throw new AuthError("Original adjustment not found on this invoice.", 404);
      if (!credit) {
        const paper = goodsAdjustmentDocument(source.document.document, entry);
        if (!paper) throw new AuthError("Original adjustment document unavailable.", 404);
        return await originalSalesRecordResponse(actor, source.sale_id, paper, "Amount adjustment", url);
      }
      const money = (amount: number) => "₹" + amount.toLocaleString("en-IN", { maximumFractionDigits: 2 });
      return await originalSalesRecordResponse(actor, source.sale_id, {
        context: credit.entry.reference + " · " + h.issued_invoice_number,
        reference: credit.entry.reference, issuer: String(h.seller_name || "Issuer not recorded"),
        rows: [["Customer", String(h.customer_name || "Walk-in")], ["Original invoice", String(h.issued_invoice_number)],
          [credit.line.name + " · original", money(credit.before)], ["Corrected charge", money(credit.after)],
          ["Customer credit", money(credit.entry.amount)]],
        notes: [credit.entry.reason.replace(/[.\s]+$/, "") + ". No stock movement."],
      }, "Credit adjustment", url);
    }
    if (operation) {
      if (!UUID.test(operation))
        throw new AuthError("Invalid original operation.", 400);
      const prior = await salesDatabase()
        .from("sales_visit_events")
        .select("id,kind,actor_id,result_snapshot")
        .eq("id", operation)
        .eq("business_id", actor.businessId)
        .eq("visit_id", id)
        .maybeSingle();
      if (prior.error)
        throw new AuthError("Could not check the original operation.", 503);
      if (
        prior.data &&
        (prior.data.actor_id !== actor.userId ||
          prior.data.kind !== "amount_correction")
      )
        throw new AuthError("Operation not authorised.", 403);
      return NextResponse.json(
        {
          result: prior.data?.result_snapshot || null,
          confirmedAbsent: !prior.data,
        },
        { headers },
      );
    }
    return NextResponse.json(
      {
        record: { ...source, document: { ...source.document, document: await correctionTaxDocument(actor.businessGroupId, source.document.document) } },
        finance: state,
        canCorrect: ["owner", "admin"].includes(actor.role),
      },
      { headers },
    );
  } catch (e) {
    return authErrorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const actor = await salesActor(true),
      body = await (await boundedBody(request, 65536)).json();
    if (
      !UUID.test(body.visit || "") ||
      !["preview", "commit"].includes(body.action) ||
      !body.request ||
      !Array.isArray(body.request.lines)
    )
      throw new AuthError("Review the correction request.", 400);
    if (!["owner", "admin"].includes(actor.role))
      throw new AuthError(
        "An owner or administrator must authorise amount corrections.",
        403,
      );
    const correction = body.request;
    if (
      !Number.isInteger(correction.revision) ||
      correction.revision < 1 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(correction.date || "") ||
      typeof correction.reason !== "string" ||
      correction.reason.trim().length < 3 ||
      correction.reason.length > 2000 ||
      correction.lines.length < 1 ||
      correction.lines.length > 150 ||
      correction.lines.some(
        (line: { lineId?: string; unitPrice?: number }) =>
          !UUID.test(line.lineId || "") ||
          typeof line.unitPrice !== "number" ||
          !Number.isFinite(line.unitPrice) ||
          line.unitPrice < 0,
      )
    )
      throw new AuthError(
        "Review the correction date, reason and prices.",
        400,
      );
    const source = await requireVisit(actor, body.visit);
    if (source.status !== "confirmed")
      throw new AuthError("Open an issued invoice.", 400);
    if (body.action === "commit") {
      if (!UUID.test(body.operation || ""))
        throw new AuthError("Keep the original operation identity.", 400);
      const prior = await salesDatabase()
        .from("sales_visit_events")
        .select("id,actor_id,kind,payload,result_snapshot")
        .eq("id", body.operation)
        .eq("business_id", actor.businessId)
        .eq("visit_id", body.visit)
        .maybeSingle();
      if (prior.error)
        throw new AuthError("Could not check the original correction.", 503);
      if (prior.data) {
        if (
          prior.data.actor_id !== actor.userId ||
          prior.data.kind !== "amount_correction" ||
          canonical(prior.data.payload.request) !== canonical(body.request)
        )
          throw new AuthError(
            "The original operation has different contents.",
            409,
          );
        return NextResponse.json(prior.data.result_snapshot, { headers });
      }
    }
    const finance = await salesFinancialState(actor, source, true),
      prices: Record<string, number> = {};
    if(Number(source.returned)>0&&(finance?.retainedBasisVersion!==1||!Array.isArray(finance.lineBasis)))throw new AuthError("Corrections after returns need the reviewed retained-unit update. Nothing changed; the original invoice and returns are retained.",503);
    for (const adjustment of finance!.adjustments)
      for (const line of adjustment.snapshot.lines)
        prices[line.lineId] = line.newPrice;
    let preview;
    try {
      preview = amountCorrectionPreview(
        await correctionTaxDocument(actor.businessGroupId, source.document.document),
        body.request.lines,
        finance!.adjustments.at(-1)?.snapshot.revised,
        prices,
        finance!.retainedBasisVersion===1?finance!.lineBasis:undefined,
      );
    } catch (e) {
      throw new AuthError((e as Error).message, 422);
    }
    if (body.action === "preview")
      return NextResponse.json(
        {
          preview,
          balanceDue: Math.max(0, finance!.balanceDue - preview.amount),
          refundAmount: Math.max(0, preview.amount - finance!.balanceDue),
        },
        { headers },
      );
    if (correction.settlement === "Refund paid") {
      if (correction.paymentSent !== true || !["Cash", "UPI", "Card", "Bank transfer"].includes(correction.method) || typeof correction.paymentReference !== "string" || correction.paymentReference.length > 200)
        throw new AuthError("Confirm the actual refund and review its optional payment reference.", 400);
      if (!correction.paymentReference.trim())
        await requireOptionalRefundReference(() => salesDatabase().rpc("sales_v2_optional_refund_reference_version", {}));
    }
    const result = await salesDatabase().rpc("sales_v2_adjust_amount", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: source.company_entity_id,
      p_actor: actor.userId,
      p_visit: source.id,
      p_operation: body.operation,
      p_request: body.request,
      p_preview: preview,
    });
    if (result.error) {
      const known =
        /revision_conflict|permission|eligibility|reason_required|invalid_adjustment|original_tax|price_reduction|actual_refund|requires_accounts_review/.test(
          result.error.message,
        );
      return NextResponse.json(
        {
          error: known
            ? result.error.message.replaceAll("_", " ")
            : "Correction status unknown. Check the original operation before retrying.",
          outcome: known ? "not_applied" : "unknown",
        },
        { status: known ? 409 : 503, headers },
      );
    }
    return NextResponse.json(result.data, { headers });
  } catch (e) {
    return authErrorResponse(e);
  }
}
