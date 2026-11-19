import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { boundedBody } from "@/lib/server/vision-storage";
import {
  salesActor,
  requireVisit,
  UUID,
  adminRole,
} from "@/lib/server/sales-workspace";
import { salesDatabase } from "@/lib/server/sales-database";
import {
  refundMethods,
  type RefundIntent,
} from "@/lib/threadflo/sales-refunds";
const json = (value: unknown) =>
  NextResponse.json(value, {
    headers: { "Cache-Control": "private, no-store" },
  });
function databaseError(message: string): never {
  const denied = /scope_denied|not_authorised/.test(message),
    missing = /not_found/.test(message),
    conflict = /changed|exceeds_payable/.test(message),
    invalid = /invalid_|date_before_return/.test(message);
  throw new AuthError(
    denied
      ? "A manager with access to this branch must record the refund."
      : missing
        ? "Original refund payable not found in this branch."
        : conflict
          ? "The refund changed or exceeds the remaining payable. Reload its details; keep the original request if its result is uncertain."
          : invalid
            ? "Check refund amounts, methods and accounting date. Payment cannot precede the return."
            : "Refund ledger unavailable. Migration 103 must be applied before recording a deferred refund.",
    denied ? 403 : missing ? 404 : conflict ? 409 : invalid ? 400 : 503,
  );
}
export async function GET(request: Request) {
  try {
    const actor = await salesActor(),
      params = new URL(request.url).searchParams,
      visit = params.get("visit") || "",
      offset = Number(params.get("offset") || 0);
    if (!UUID.test(visit) || !Number.isSafeInteger(offset) || offset < 0)
      throw new AuthError("Check the refund request.", 400);
    const source = await requireVisit(actor, visit);
    const result = await salesDatabase().rpc("sales_refund_state", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: source.company_entity_id,
      p_actor: actor.userId,
      p_visit: visit,
      p_offset: offset,
    });
    if (result.error) databaseError(result.error.message);
    return json({
      payables: result.data.payables.slice(0, 30),
      payments: result.data.payments.slice(0, 30),
      next:
        result.data.payables.length > 30 || result.data.payments.length > 30
          ? offset + 30
          : null,
    });
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : NextResponse.json(
          { error: "Refund ledger unavailable. No balance can be confirmed." },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        );
  }
}
export async function POST(request: Request) {
  try {
    if (
      request.headers.get("origin") &&
      request.headers.get("origin") !== new URL(request.url).origin
    )
      throw new AuthError("Request not allowed.", 403);
    const actor = await salesActor(true);
    if (!adminRole(actor.role))
      throw new AuthError("A manager must record refunds.", 403);
    const body = (await (
      await boundedBody(request, 16 * 1024)
    ).json()) as RefundIntent;
    if (
      !body ||
      body.version !== 1 ||
      !UUID.test(body.visit) ||
      !UUID.test(body.payable) ||
      !UUID.test(body.operation) ||
      !Number.isSafeInteger(body.revision) ||
      body.revision < 1 ||
      !Array.isArray(body.payments) ||
      body.payments.length < 1 ||
      body.payments.length > 4 ||
      body.payments.some(
        (p) =>
          !p ||
          !refundMethods.includes(p.method) ||
          !Number.isFinite(p.amount) ||
          p.amount <= 0 ||
          Math.abs(p.amount * 100 - Math.round(p.amount * 100)) > 0.00001 ||
          typeof p.reference !== "string" ||
          p.reference.length > 200,
      ) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(body.date) ||
      Number.isNaN(Date.parse(body.date)) ||
      new Date(body.date).toISOString().slice(0, 10) !== body.date
    )
      throw new AuthError(
        "Check refund amounts, method, date and operation identity.",
        400,
      );
    const source = await requireVisit(actor, body.visit);
    const result = await salesDatabase().rpc("sales_refund_payment_command", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: source.company_entity_id,
      p_actor: actor.userId,
      p_visit: body.visit,
      p_payable: body.payable,
      p_operation: body.operation,
      p_revision: body.revision,
      p_payments: body.payments,
      p_date: body.date,
      p_demo: actor.isDemo,
    });
    if (result.error) {
      // These failures occur only after the idempotency lookup found no prior
      // commit for this exact operation. The transaction has rolled back.
      if (
        /refund_changed|refund_exceeds_payable|invalid_refund_date|refund_date_before_return|refund_backdate_not_authorised/.test(
          result.error.message,
        )
      )
        return NextResponse.json(
          {
            error:
              "This payment request was not committed. Reload the current payable and review it again.",
            rejectedUncommitted: true,
          },
          { status: 409, headers: { "Cache-Control": "no-store" } },
        );
      databaseError(result.error.message);
    }
    return json(result.data);
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : NextResponse.json(
          {
            error:
              "Refund payment result could not be confirmed. Keep the original request and retry it.",
          },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        );
  }
}
