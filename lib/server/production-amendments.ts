import { isConflictCode } from "@/lib/server/conflict-code";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type {
  AmendmentCommand,
  AmendmentContext,
} from "@/lib/production/amendments";
import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { productionAccess, productionLocalDB } from "./production-workspace";
import { UUID } from "./sales-workspace";

async function rpc(name: string, args: Record<string, unknown>) {
  try {
    const local = productionLocalDB();
    if (local) {
      const placeholders = Object.keys(args)
        .map((_, index) => `$${index + 1}`)
        .join(",");
      return (
        await local.query(
          `select public.${name}(${placeholders}) result`,
          Object.values(args),
        )
      ).rows[0].result;
    }
    const { data, error } = await createSupabaseAdminClient().rpc(name, args);
    if (error) throw error;
    return data;
  } catch (error) {
    const { code, message = "" } = error as { code?: string; message?: string };
    if (code === "42501")
      throw new AuthError("This work is not authorised in this store.", 403);
    if (isConflictCode(code) && message === "demand_already_planned")
      // Same rolled-back code as other conflicts (client reloads); only the explanation differs.
      throw new AuthError(
        "This quantity is more than the Sales Order still needs. Keep it at or below the quantity left to plan for that Sales Order line, or change the Sales Order first. Nothing changed.",
        409,
        "amendment_not_committed",
      );
    if (isConflictCode(code))
      throw new AuthError(
        "The plan, piece custody or response changed. Keep the original request and reload before making a different change.",
        409,
        /^(order_revision_conflict|piece_custody_changed|piece_change_pending|response_already_recorded|demand_already_planned|rejected_piece_return_required)$/.test(
          message,
        )
          ? "amendment_not_committed"
          : undefined,
      );
    if (/issued_allocation_ambiguous/.test(message))
      throw new AuthError(
        "Issued garment quantities cannot be inferred from material units. Original issued work remains locked.",
        409,
      );
    if (
      /invalid_|required|select_actual|record_actual|retain_original|locked|pending|source_not_open|legacy_source_quantity/.test(
        message,
      )
    )
      throw new AuthError(
        "Review the original item, selected piece identities and recorded worker response. Nothing changed.",
        400,
      );
    throw new AuthError(
      "Production amendment could not be confirmed. Retain and retry the exact request; the approved amendment migration must be installed.",
      503,
    );
  }
}
export async function productionAmendmentContext(
  actor: OperationalActor,
  entity: string,
  order: string,
): Promise<AmendmentContext> {
  await productionAccess(actor, entity, "save");
  if (!UUID.test(order))
    throw new AuthError("Choose the original Production Order.", 400);
  return rpc("production_order_amendment_context", {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: entity,
    p_actor: actor.userId,
    p_order: order,
  });
}
export async function commitProductionAmendment(
  actor: OperationalActor,
  command: AmendmentCommand,
) {
  await productionAccess(actor, command.entity, "save");
  if (
    command.version !== 1 ||
    !UUID.test(command.orderId) ||
    !UUID.test(command.operationId) ||
    !Number.isSafeInteger(command.revision) ||
    command.revision < 1 ||
    !["edit", "request", "respond"].includes(command.action)
  )
    throw new AuthError("Invalid amendment identity.", 400);
  const text = (value: unknown, max: number, required = false) =>
    typeof value === "string" &&
    value.length <= max &&
    (!required || value.trim().length > 0);
  if (
    (command.action === "edit" &&
      (!text(command.due, 10) ||
        (command.due !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(command.due)) ||
        !text(command.contact, 200) ||
        !text(command.internalNotes, 10000) ||
        !Array.isArray(command.items) ||
        command.items.length < 1 ||
        command.items.length > 100 ||
        new Set(command.items.map((item) => item.id)).size !==
          command.items.length ||
        command.items.some(
          (item) =>
            !UUID.test(item.id) ||
            !Number.isFinite(item.quantity) ||
            item.quantity < 0 ||
            !text(item.description, 500, true) ||
            !text(item.instructions, 10000),
        ))) ||
    (command.action === "request" &&
      (!UUID.test(command.jobId) ||
        !UUID.test(command.itemId) ||
        !Array.isArray(command.pieces) ||
        command.pieces.length < 1 ||
        command.pieces.length > 100 ||
        command.pieces.some((id) => !UUID.test(id)) ||
        new Set(command.pieces).size !== command.pieces.length ||
        !text(command.instructions, 10000, true) ||
        !text(command.reason, 2000, true))) ||
    (command.action === "respond" &&
      (!UUID.test(command.requestId) ||
        typeof command.accepted !== "boolean" ||
        !text(command.method, 120, true) ||
        !text(command.note, 2000, true)))
  )
    throw new AuthError(
      "Review the selected original items and actual worker response.",
      400,
    );
  return rpc("commit_production_order_amendment", {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: command.entity,
    p_actor: actor.userId,
    p_operation: command.operationId,
    p_request: command,
  });
}

/** Only already-authorised job documents use this. Pending communication is
 * printable only when explicitly requested and is unmistakably non-effective. */
export async function productionJobSlipAmendments(
  actor: OperationalActor,
  entity: string,
  jobId: string,
  requestId = "",
) {
  await productionAccess(actor, entity, "save");
  if (!UUID.test(jobId) || (requestId && !UUID.test(requestId)))
    throw new AuthError("Invalid original amendment.", 400);
  const local = productionLocalDB();
  let rows: any[];
  if (local)
    rows = (
      await local.query(
        "select * from public.production_change_requests where business_id=$1 and company_entity_id=$2 and job_id=$3 order by revision limit 101",
        [actor.businessId, entity, jobId],
      )
    ).rows;
  else {
    let query = createSupabaseAdminClient()
      .from("production_change_requests")
      .select("*")
      .eq("business_id", actor.businessId)
      .eq("company_entity_id", entity)
      .eq("job_id", jobId)
      .order("revision")
      .limit(101);
    const { data, error } = await query;
    if (error)
      throw new AuthError(
        "Amendment history unavailable. Original slip was not replaced.",
        503,
      );
    rows = data || [];
  }
  if (rows.length > 100)
    throw new AuthError("Amendment history requires a paged document.", 409);
  const target = requestId ? rows.find((row) => row.id === requestId) : null;
  if (requestId && !target)
    throw new AuthError("Amendment unavailable for this original job.", 404);
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const responses = local
    ? (
        await local.query(
          "select * from public.production_change_responses where request_id=any($1::uuid[])",
          [ids],
        )
      ).rows
    : await createSupabaseAdminClient()
        .from("production_change_responses")
        .select("*")
        .in("request_id", ids)
        .then(({ data, error }) => {
          if (error) throw new AuthError("Worker responses unavailable.", 503);
          return data || [];
        });
  return rows.flatMap((row) => {
    const response = responses.find(
      (response) => response.request_id === row.id,
    );
    if (target && row.revision > target.revision) return [];
    if (response?.accepted !== true && row.id !== requestId) return [];
    return [
      {
        revision: row.revision as number,
        accepted: response?.accepted === true,
        declined: response?.accepted === false,
        pieces: row.pieces.map(
          (piece: { barcode: string }) => piece.barcode,
        ) as string[],
        instructions: row.instructions as string,
        originalInstructions: row.original_instructions as string,
        recordedAt: (response?.created_at || row.created_at) as string,
      },
    ];
  });
}
