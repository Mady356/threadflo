import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import {
  assertOperationRole,
  hashPayload,
  requireOperationalActor,
} from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { boundedBody } from "@/lib/server/vision-storage";
import { UUID } from "@/lib/server/sales-workspace";
import {
  purchaseCreditBases,
  purchaseReturnValue,
} from "@/lib/threadflo/purchase-return-basis";
import { purchaseFinancialPosition, type PurchaseFinancialState } from "@/lib/threadflo/purchase-financial-basis";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const actor = await requireOperationalActor({ write: true });
    assertOperationRole(actor.role, "purchase_return");
    const body = await (await boundedBody(request, 512 * 1024)).json();
    const resolving = body.action === "resolve";
    if (
      !UUID.test(body.id || "") ||
      !UUID.test(body.purchaseId || "") ||
      (!resolving &&
        (typeof body.date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(body.date) ||
          typeof body.reason !== "string" ||
          !body.reason.trim() ||
          body.reason.length > 2400 ||
          !Array.isArray(body.lines) ||
          !body.lines.length ||
          body.lines.length > 150))
    )
      throw new AuthError("Invalid return request.", 400);
    if (!resolving)
      for (const line of body.lines)
        if (
          !UUID.test(line.productId || "") ||
          !UUID.test(line.location || "") ||
          !UUID.test(line.operationId || "") ||
          typeof line.quantity !== "number" ||
          !Number.isFinite(line.quantity) ||
          line.quantity <= 0 ||
          (line.unitIds !== undefined && (
            !Array.isArray(line.unitIds) || line.unitIds.length !== line.quantity ||
            line.unitIds.some((id: unknown) => typeof id !== "string" || !UUID.test(id)) ||
            new Set(line.unitIds).size !== line.unitIds.length
          )) ||
          typeof line.credit !== "number" ||
          !Number.isFinite(line.credit) ||
          line.credit < 0
        )
          throw new AuthError(
            "Review return quantities and source locations.",
            400,
          );
    const db = createSupabaseAdminClient(),
      purchase = await db
        .from("purchase_entries")
        .select("company_entity_id")
        .eq("id", body.purchaseId)
        .eq("business_group_id", actor.businessGroupId)
        .maybeSingle();
    if (purchase.error)
      throw new AuthError(
        "Could not check original purchase. Your return is retained.",
        503,
      );
    if (!purchase.data) throw new AuthError("Purchase unavailable.", 404);
    await assertCaptureAccess(
      db,
      actor,
      purchase.data.company_entity_id,
      "invoice",
    );
    if (resolving) {
      const { data, error } = await db.rpc("purchase_return_resolve", {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_actor: actor.userId,
        p_purchase: body.purchaseId,
        p_event: body.id,
      });
      if (error)
        throw new AuthError(
          "Could not resolve and fence the saved return. Keep the original request.",
          503,
        );
      return NextResponse.json(data, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const clientHash = hashPayload(body),
      prior = await db
        .from("purchase_return_batches")
        .select("purchase_id,response")
        .eq("id", body.id)
        .eq("business_id", actor.businessId)
        .maybeSingle();
    if (prior.error)
      throw new AuthError(
        "Could not check the retained return. Retry the same request.",
        503,
      );
    if (prior.data) {
      if (
        prior.data.purchase_id !== body.purchaseId ||
        prior.data.response.clientHash !== clientHash
      )
        throw new AuthError(
          "This return identity belongs to another saved request.",
          409,
        );
      return NextResponse.json(prior.data.response, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    let basis: Record<string, unknown> | null = null;
    if (body.lines.some((line: any) => line.sourceLine)) {
      const [receipt, original, returns] = await Promise.all([
        db
          .from("purchase_invoice_receipts")
          .select("document,line_ids")
          .eq("purchase_id", body.purchaseId)
          .eq("business_id", actor.businessId)
          .maybeSingle(),
        db
          .from("purchase_entries")
          .select("total")
          .eq("id", body.purchaseId)
          .eq("business_group_id", actor.businessGroupId)
          .single(),
        db.rpc("purchase_financial_state", { p_business: actor.businessId, p_group: actor.businessGroupId, p_actor: actor.userId, p_purchase: body.purchaseId }),
      ]);
      if (receipt.error || original.error || returns.error || !receipt.data)
        throw new AuthError("The original return basis is unavailable.", 503);
      const document = receipt.data.document as VoucherDocument,
        financialState = returns.data as PurchaseFinancialState,
        position = purchaseFinancialPosition(document, Number(original.data.total), financialState),
        bases = position.bases,
        cursor = new Map<string, number>();
      if (body.basisVersion !== financialState.version) throw new AuthError("The return financial basis changed since review. Check the saved return state, then review current values again.",409);
      const allocations = body.lines.map((line: any) => {
        if (
          !UUID.test(line.sourceLine || "") ||
          typeof line.colour !== "string" ||
          typeof line.size !== "string" ||
          line.colour.length > 80 ||
          line.size.length > 80
        )
          throw new AuthError("Identify the original item variant.", 400);
        const index = receipt.data!.line_ids.indexOf(line.sourceLine),
          source = document.lines[index];
        if (!source || source.pid !== line.productId)
          throw new AuthError(
            "The return item does not belong to this original invoice.",
            409,
          );
        const previous =
          cursor.get(line.sourceLine) ??
          position.returned[index];
        const value = purchaseReturnValue(
          bases[index],
          previous,
          line.quantity,
        );
        cursor.set(line.sourceLine, previous + line.quantity);
        if (Math.abs(line.credit - value.total) > 0.001)
          throw new AuthError(
            "The source value changed. Review this return before confirming.",
            409,
          );
        return {
          sourceIndex: index,
          sourceLine: line.sourceLine,
          colour: line.colour,
          size: line.size,
          total: value.total,
          returnedBefore: previous,
          source: {
            sourceLine: line.sourceLine,
            sourceDocumentLineId: source.id,
            colour: line.colour,
            size: line.size,
            location: line.location,
            batchId: body.id,
            ...(line.unitIds ? { unitIds: line.unitIds } : {}),
          },
          taxSnapshot: {
            amount: Math.round(value.total * 100),
            taxable: Math.round(value.base * 100),
            cgst: Math.round(value.cgst * 100),
            sgst: Math.round(value.sgst * 100),
            igst: Math.round(value.igst * 100),
            utgst: 0,
            roundOff: Math.round(value.other * 100),
            hsn: value.hsn,
            rate: value.rate,
          },
        };
      });
      basis = { document, clientHash, allocations, financialVersion: financialState.version };
    } else
      throw new AuthError(
        "Reload this return to review its exact original items and variants.",
        409,
      );
    const { data, error } = await db.rpc("purchase_return_batch", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_actor: actor.userId,
      p_purchase: body.purchaseId,
      p_event: body.id,
      p_date: body.date,
      p_reason: body.reason,
      p_lines: body.lines.map((line: Record<string, unknown>) => ({
        ...line,
        requestHash: hashPayload(line),
      })),
      p_demo: actor.isDemo,
      p_basis: basis,
    });
    if (error)
      throw new AuthError(
        /function|schema cache/.test(error.message)
          ? "Install the reviewed Purchase return update. The saved return has not been posted."
          : /not_authorised|permission/.test(error.message)
            ? "Your role cannot return this purchase."
            : "Return availability or values changed. No part of this return was posted. Retry the saved request or review the original purchase.",
        /function|schema cache/.test(error.message)
          ? 503
          : /not_authorised|permission/.test(error.message)
            ? 403
            : 409,
      );
    return NextResponse.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
export async function GET(request: Request) {
  try {
    const actor = await requireOperationalActor();
    assertOperationRole(actor.role, "purchase_return");
    const id = new URL(request.url).searchParams.get("id") || "";
    if (!UUID.test(id)) throw new AuthError("Invalid return reference.", 400);
    const db = createSupabaseAdminClient(),
      batch = await db
        .from("purchase_return_batches")
        .select("*")
        .eq("id", id)
        .eq("business_id", actor.businessId)
        .maybeSingle();
    if (batch.error || !batch.data)
      throw new AuthError("Recorded return unavailable.", 404);
    const p = await db
      .from("purchase_entries")
      .select("company_entity_id,total")
      .eq("id", batch.data.purchase_id)
      .eq("business_group_id", actor.businessGroupId)
      .single();
    if (p.error) throw new AuthError("Original purchase unavailable.", 404);
    await assertCaptureAccess(db, actor, p.data.company_entity_id, "invoice");
    const ids = (batch.data.response.returns || []).map(
        (row: any) => row.returnId,
      ),
      [credit, outbox, cloud] = await Promise.all([
        db
          .from("purchase_supplier_credit_notes")
          .select("*")
          .eq("business_id", actor.businessId)
          .eq("return_batch_id", id)
          .maybeSingle(),
        db
          .from("bridge_financial_outbox")
          .select("record_id,status,sync_job_id")
          .eq("business_id", actor.businessId)
          .in("record_id", ids),
        db
          .from("bridge_cloud_outbox")
          .select("record_id,status")
          .eq("business_id", actor.businessId)
          .in("record_id", ids),
      ]);
    const jobs =
        outbox.data?.flatMap((row) =>
          row.sync_job_id ? [row.sync_job_id] : [],
        ) || [],
      ack = jobs.length
        ? await db
            .from("sync_jobs")
            .select("id,status")
            .eq("business_id", actor.businessId)
            .in("id", jobs)
        : { data: [], error: null };
    const statuses = ids.map((id: string) => {
      const row = outbox.data?.find((row) => row.record_id === id);
      return (
        cloud.data?.find((row) => row.record_id === id)?.status ||
        ack.data?.find((job) => job.id === row?.sync_job_id)?.status ||
        row?.status ||
        "not_queued"
      );
    });
    const accounting =
      outbox.error || cloud.error || ack.error
        ? "Status unavailable"
        : statuses.length &&
            statuses.every((value: string) => value === "completed")
          ? "Acknowledged"
          : statuses.some((value: string) =>
                ["failed", "blocked", "uncertain", "cancelled"].includes(value),
              )
            ? "Needs attention"
            : statuses.some((value: string) =>
                  [
                    "pending",
                    "queued",
                    "running",
                    "checking",
                    "processing",
                  ].includes(value),
                )
              ? "Queued"
              : "Not queued";
    if (credit.error)
      throw new AuthError("Supplier credit-note status unavailable.", 503);
    const document = batch.data.request[5]?.document as
      VoucherDocument | undefined;
    let display = null;
    if (document) {
      const bases = purchaseCreditBases(document, Number(p.data.total)),
        allocations = batch.data.request[5].allocations,
        stored = batch.data.request[3],
        locations = await db
          .from("inventory_locations")
          .select("id,name")
          .eq("company_entity_id", p.data.company_entity_id);
      if (locations.error)
        throw new AuthError("Return locations unavailable.", 503);
      const items = stored.map((line: any, index: number) => {
        const allocation = allocations[index],
          source = document.lines[allocation.sourceIndex];
        return {
          id: line.itemId,
          sourceLine: line.sourceLine,
          productId: line.productId,
          name: source.name,
          code: source.code,
          supplierCode: source.supplierCode,
          originalRate: source.rate,
          originalDiscountPercent: source.disc,
          unit: source.unit || "pcs",
          colour: line.colour,
          size: line.size,
          quantity: Number(source.qty),
          returned: allocation.returnedBefore,
          basis: bases[allocation.sourceIndex],
          availability: [
            { locationId: line.location, quantity: line.quantity },
          ],
        };
      });
      display = {
        plan: {
          purchaseId: batch.data.purchase_id,
          entity: p.data.company_entity_id,
          supplier: String(document.h.supplier_name || "Supplier"),
          supplierId: String(document.h.party || ""),
          invoice: String(document.h.bill_no || ""),
          reference: String(document.h.vchr || ""),
          buyerName: String(document.h.buyer_name || ""),
          date: String(document.h.date),
          total: Number(p.data.total),
          sourceUrl: document.sourceUrl,
          items,
          locations: locations.data || [],
        },
        intent: {
          version: 3,
          id: batch.data.id,
          purchaseId: batch.data.purchase_id,
          date: batch.data.request[1],
          reason: batch.data.request[2],
          basisVersion: batch.data.request[5]?.financialVersion,
          lines: stored.map((line: any, index: number) => {
            const t = allocations[index].taxSnapshot;
            return {
              ...line,
              value: {
                base: t.taxable / 100,
                cgst: t.cgst / 100,
                sgst: t.sgst / 100,
                igst: t.igst / 100,
                other: t.roundOff / 100,
                total: t.amount / 100,
                hsn: t.hsn,
                rate: t.rate,
              },
            };
          }),
        },
      };
    }
    return NextResponse.json(
      {
        ...batch.data,
        display,
        creditNote: credit.data,
        accounting,
        total: Number(p.data.total),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
