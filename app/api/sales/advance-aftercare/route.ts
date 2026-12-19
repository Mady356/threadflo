import { NextResponse } from "next/server";
import { AuthError, authErrorResponse } from "@/lib/server/auth";
import { boundedBody } from "@/lib/server/vision-storage";
import {
  allowedEntities,
  adminRole,
  salesActor,
  UUID,
} from "@/lib/server/sales-workspace";
import { originalSalesRecordResponse } from "@/lib/server/share/original-sales-record";
import { advanceRefundReceipt } from "@/lib/threadflo/advance-refund-receipt";
import { salesDatabase } from "@/lib/server/sales-database";
import {
  readAdvanceAftercareIntent,
  readAdvanceAftercareResult,
  readAdvanceAftercareState,
} from "@/lib/threadflo/sales-advance-aftercare";
import {
  readAdvanceManagementIntent,
  readAdvanceManagementResult,
  readAdvanceManagementState,
  readAdvanceManagementTargets,
} from "@/lib/threadflo/sales-advance-management";
const headers = { "Cache-Control": "private, no-store" };
const json = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers });
async function scope(entity: string, order: string, write = false) {
  const actor = await salesActor(write);
  if (!UUID.test(entity) || !UUID.test(order))
    throw new AuthError("Choose the original order and store.", 400);
  if (!(await allowedEntities(actor)).includes(entity))
    throw new AuthError("Store not authorised.", 403);
  if (write && !adminRole(actor.role))
    throw new AuthError("A manager must record advance aftercare.", 403);
  return actor;
}
function databaseError(code: string | undefined, message: string): never {
  if (code === "42501" || /scope_denied|not_authorised/.test(message))
    throw new AuthError(
      "Advance aftercare is not authorised in this store.",
      403,
    );
  if (code === "P0002")
    throw new AuthError(
      "Original advance source not found in this store.",
      404,
    );
  throw new AuthError(
    "The advance operation could not be confirmed. Keep its original request; no payment or credit is assumed.",
    503,
  );
}
export async function GET(request: Request) {
  try {
    const q = new URL(request.url).searchParams,
      entity = q.get("entity") || "",
      orderId = q.get("order") || "",
      operation = q.get("operation"),
      offset = Number(q.get("offset") || 0),
      actor = await scope(entity, orderId);
    if (
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > 100000 ||
      (operation && !UUID.test(operation))
    )
      throw new AuthError("Keep the original advance operation and page.", 400);
    if (q.get("management") === "1" || q.get("version") === "2") {
      if (
        entity !== entity.toLowerCase() ||
        orderId !== orderId.toLowerCase() ||
        (operation && operation !== operation.toLowerCase())
      )
        throw new AuthError(
          "Keep the canonical original advance identifiers.",
          400,
        );
      const targets = q.get("targets") === "1",
        query = q.get("q") || "";
      if ((targets && operation) || query.length > 100)
        throw new AuthError(
          "Keep the original advance source and order search.",
          400,
        );
      const result = await salesDatabase().rpc(
        operation
          ? "sales_v2_advance_management_operation"
          : targets
            ? "sales_v2_advance_management_targets"
            : "sales_v2_advance_management_state",
        {
          p_business: actor.businessId,
          p_group: actor.businessGroupId,
          p_entity: entity,
          p_actor: actor.userId,
          p_order: orderId,
          ...(operation
            ? { p_operation: operation }
            : { p_offset: offset, ...(targets ? { p_query: query } : {}) }),
        },
      );
      if (result.error) databaseError(result.error.code, result.error.message);
      if (operation) {
        const v = result.data;
        if (
          v?.version !== 2 ||
          v.orderId !== orderId ||
          v.entity !== entity ||
          v.operation !== operation ||
          typeof v.confirmedAbsent !== "boolean" ||
          (v.confirmedAbsent
            ? v.request !== null || v.result !== null
            : !v.request || !v.result)
        )
          throw new AuthError(
            "Original advance operation could not be verified.",
            503,
          );
        if (!v.confirmedAbsent) {
          const intent = readAdvanceManagementIntent({version:2,entity,orderId,operation,request:v.request});
          const original = readAdvanceManagementResult(v.result,intent);
          if(q.get("document") === "refund") {
            if(intent.request.action !== "refund_payment") throw new AuthError("Original advance payout receipt unavailable.",404);
            const {data:issuer,error} = await salesDatabase().from("company_entities").select("name").eq("id",entity).eq("business_group_id",actor.businessGroupId).maybeSingle();
            if(error || !issuer) throw new AuthError("Could not check the original store.",503);
            const paper = advanceRefundReceipt(original,intent.request,issuer.name);
            return await originalSalesRecordResponse(actor,orderId,paper,"Advance refund receipt",new URL(request.url));
          }
        } else if(q.get("document") === "refund") throw new AuthError("Original advance payout receipt unavailable.",404);
        return json(v);
      }
      if (targets) {
        if (!UUID.test(String(result.data?.customerId || "")))
          throw new AuthError(
            "The original customer could not be verified.",
            503,
          );
        return json(
          readAdvanceManagementTargets(
            result.data,
            {
              entity,
              orderId,
              customerId: result.data.customerId,
            },
            query,
            offset,
          ),
        );
      }
      return json(
        readAdvanceManagementState(result.data, { entity, orderId }, offset),
      );
    }
    const result = await salesDatabase().rpc(
      operation
        ? "sales_v2_advance_aftercare_operation"
        : "sales_v2_advance_aftercare_state",
      {
        p_business: actor.businessId,
        p_group: actor.businessGroupId,
        p_entity: entity,
        p_actor: actor.userId,
        p_order: orderId,
        ...(operation ? { p_operation: operation } : { p_offset: offset }),
      },
    );
    if (result.error) databaseError(result.error.code, result.error.message);
    if (operation) {
      const v = result.data;
      if (
        v?.version !== 1 ||
        v.orderId !== orderId ||
        v.entity !== entity ||
        v.operation !== operation ||
        typeof v.confirmedAbsent !== "boolean" ||
        (v.confirmedAbsent
          ? v.result !== null || v.request !== null
          : !v.result || !v.request)
      )
        throw new AuthError(
          "Original advance operation could not be verified.",
          503,
        );
      if (!v.confirmedAbsent)
        readAdvanceAftercareResult(
          v.result,
          readAdvanceAftercareIntent({
            version: 1,
            entity,
            orderId,
            operation,
            request: v.request,
          }),
        );
      return json(v);
    }
    return json(
      readAdvanceAftercareState(result.data, { entity, orderId }, offset),
    );
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : json(
          {
            error:
              "Original advance liabilities are unavailable. Nothing has changed.",
          },
          503,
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
    let intent;
    try {
      const body = await (await boundedBody(request, 16 * 1024)).json();
      intent =
        body?.version === 2
          ? readAdvanceManagementIntent(body)
          : readAdvanceAftercareIntent(body);
    } catch {
      throw new AuthError(
        "Review the original advance source, amount and payment attestation.",
        400,
      );
    }
    const actor = await scope(intent.entity, intent.orderId, true);
    const result = await salesDatabase().rpc("sales_v2_fulfilment_command", {
      p_business: actor.businessId,
      p_group: actor.businessGroupId,
      p_entity: intent.entity,
      p_actor: actor.userId,
      p_order: intent.orderId,
      p_operation: intent.operation,
      p_request: {
        action: intent.version === 2 ? "manage_advance" : "advance_aftercare",
        request: intent.request,
        demo: actor.isDemo,
      },
    });
    if (result.error) {
      if (intent.version === 2) {
        // Only an explicit, known transaction rollback permits re-review with
        // a new identity. A lost response or changed original operation does not.
        if (
          ["P0001", "40001", "PT409"].includes(result.error.code || "") &&
          /^(advance_source_changed|advance_target_changed|advance_target_not_eligible|advance_refund_changed|advance_exceeds_available|advance_refund_exceeds_payable|invalid_advance_management_request|invalid_advance_management_amount|invalid_advance_date|verify_actual_advance_refund)$/.test(
            result.error.message,
          )
        )
          return json(
            {
              error:
                "This request was not committed. Reload the original advance and review again.",
              rejectedUncommitted: true,
            },
            409,
          );
        databaseError(result.error.code, result.error.message);
      }
      if (
        /advance_source_changed|advance_refund_changed|advance_exceeds_available|advance_refund_exceeds_payable|invalid_advance_|verify_actual_advance_refund/.test(
          result.error.message,
        )
      )
        return json(
          {
            error:
              "This new request was not committed. Reload the original liability and review it again.",
            rejectedUncommitted: true,
          },
          409,
        );
      databaseError(result.error.code, result.error.message);
    }
    return json(
      intent.version === 2
        ? readAdvanceManagementResult(result.data, intent)
        : readAdvanceAftercareResult(result.data, intent),
    );
  } catch (error) {
    return error instanceof AuthError
      ? authErrorResponse(error)
      : json(
          {
            error:
              "Advance aftercare result is uncertain. Keep the unchanged original request and check its operation before retrying.",
          },
          503,
        );
  }
}
