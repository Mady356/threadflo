import { isConflictCode } from "@/lib/server/conflict-code";
import { randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import {
  productionAccess,
  productionLocalDB,
  productionLimitedRows,
  productionActorName,
} from "./production-workspace";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { hashPayload, type OperationalActor } from "./operational/authz";
import { UUID } from "./sales-workspace";
import {
  transferEffects,
  type Transfer,
  type TransferAction,
  type TransferDiscrepancy,
  type TransferWriteOff,
} from "@/lib/production/transfers";
import type { Stock } from "@/lib/production/workspace";
import { businessDisplayCode } from "@/lib/threadflo/display-code";
export async function transferMovements(
  actor: OperationalActor,
  entity: string,
  id: string,
  offset: number,
) {
  await productionAccess(actor, entity);
  if (
    !UUID.test(id) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 100000
  )
    throw new AuthError("Invalid transfer history page.", 400);
  const [row] = await productionLimitedRows(
    "godown_transfers",
    { id, business_id: actor.businessId, company_entity_id: entity },
    { limit: 1 },
  );
  if (!row || row.status === "draft")
    throw new AuthError("Recorded transfer unavailable.", 404);
  const rows = await productionLimitedRows(
    "inventory_movements",
    {
      business_group_id: actor.businessGroupId,
      from_entity_id: entity,
      related_entity_type: "godown_transfer",
      related_entity_id: id,
    },
    { order: "created_at", ascending: false, offset, limit: 51 },
  );
  return {
    document: row.document,
    movements: rows.slice(0, 50).map((move) => ({
      id: move.id,
      product: move.product_id,
      from: move.from_location_id,
      to: move.to_location_id,
      quantity: Number(move.quantity),
      reason: move.reason,
      actor: move.authorized_by,
      createdBy: move.created_by,
      at: move.created_at,
    })),
    next: rows.length > 50 ? offset + 50 : null,
  };
}
export async function listTransfers(
  actor: OperationalActor,
  entity: string,
  id: string,
  offset: number,
  query = "",
  state = "active",
) {
  await productionAccess(actor, entity);
  if (
    (id && !UUID.test(id)) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 100000 ||
    query.length > 200 ||
    !["active", "completed"].includes(state)
  )
    throw new AuthError("Invalid transfer request.", 400);
  const local = productionLocalDB();
  let rows: any[];
  if (!id) {
    const args = {
      p_business: actor.businessId,
      p_entity: entity,
      p_actor: actor.userId,
      p_query: query,
      p_state: state,
      p_offset: offset,
    };
    if (local)
      rows = (
        await local.query(
          "select * from public.production_transfer_search($1,$2,$3,$4,$5,$6)",
          Object.values(args),
        )
      ).rows;
    else {
      const result = await createSupabaseAdminClient().rpc(
        "production_transfer_search",
        args,
      );
      if (result.error)
        throw new AuthError(
          "Transfer search is unavailable. The Production transfer search migration is required.",
          503,
        );
      rows = result.data || [];
    }
  } else if (local) {
    rows = (
      await local.query(
        `select document from godown_transfers where business_id=$1 and company_entity_id=$2 and (status<>'draft' or created_by=$3)${id ? " and id=$4" : ""} order by updated_at desc,id limit 26 offset $${id ? 5 : 4}`,
        [actor.businessId, entity, actor.userId, ...(id ? [id] : []), offset],
      )
    ).rows;
  } else {
    let query = createSupabaseAdminClient()
      .from("godown_transfers")
      .select("document")
      .eq("business_id", actor.businessId)
      .eq("company_entity_id", entity)
      .or(`status.neq.draft,created_by.eq.${actor.userId}`);
    if (id) query = query.eq("id", id);
    const result = await query
      .order("updated_at", { ascending: false })
      .order("id")
      .range(offset, offset + 25);
    if (result.error)
      throw new AuthError(
        "Transfers unavailable. Migration 097 is required.",
        503,
      );
    rows = result.data;
  }
  if (id && !rows.length) throw new AuthError("Transfer unavailable.", 404);
  const ids = id
    ? [
        ...new Set(
          (rows[0].document.lines as Transfer["lines"]).flatMap((line) =>
            [line.stockId, line.custodyId].filter((value): value is string =>
              Boolean(value),
            ),
          ),
        ),
      ]
    : [];
  const stocks = ids.length
    ? await productionLimitedRows(
        "inventory_units",
        { company_entity_id: entity, id: ids },
        { limit: 200 },
      )
    : undefined;
  return {
    transfers: rows.slice(0, 25).map((row) => row.document),
    next: rows.length > 25 ? offset + 25 : null,
    ...(stocks
      ? {
          stocks: stocks.map((stock) => ({
            ...stock,
            quantity: Number(stock.quantity),
          })),
        }
      : {}),
  };
}
/** A read can recover the exact immutable result, but an absent row is not
 * permission to discard an interrupted request. A late request can still be
 * running; callers may only retry the same identity/payload after this read. */
export async function transferOperation(
  actor: OperationalActor,
  entity: string,
  id: string,
  operation: string,
  hash: string,
) {
  await productionAccess(actor, entity, "move");
  if (!UUID.test(id) || !UUID.test(operation) || !/^[a-f0-9]{64}$/.test(hash))
    throw new AuthError("Invalid original transfer identity.", 400);
  const [prior] = await productionLimitedRows(
    "operational_idempotency_keys",
    {
      business_id: actor.businessId,
      operation: "godown_transfer",
      idempotency_key: operation,
    },
    { limit: 1 },
  );
  const identity = { version: 1, entity, operation, requestHash: hash };
  if (!prior)
    return { ...identity, notRecordedAtRead: true, retryOriginalOnly: true };
  if (prior.request_hash !== hash)
    throw new AuthError(
      "The retained transfer request does not match its original operation.",
      409,
      "transfer_operation_changed",
    );
  const result = prior.response_snapshot;
  if (prior.status !== "committed" || !result?.document)
    throw new AuthError(
      "Original transfer status is not confirmed. Keep the retained request.",
      503,
    );
  if (result.document.entity !== entity || result.document.id !== id)
    throw new AuthError("Original transfer unavailable in this location.", 404);
  return { ...result, ...identity };
}
export async function recordTransfer(
  actor: OperationalActor,
  body: {
    entity: string;
    operation: string;
    action: TransferAction;
    document: Transfer;
    arrivals?: { id: string; quantity: number }[];
    discrepancy?: TransferDiscrepancy;
    writeOff?: TransferWriteOff;
  },
) {
  await productionAccess(actor, body.entity, "move");
  const input = body.document;
  if (
    !UUID.test(body.operation || "") ||
    !input ||
    !UUID.test(input.id || "") ||
    input.entity !== body.entity ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    !["save", "dispatch", "arrive", "receive_now", "discrepancy", "write_off"].includes(
      body.action,
    )
  )
    throw new AuthError("Invalid transfer identity.", 400);
  const hash = hashPayload(body),
    [prior] = await productionLimitedRows(
      "operational_idempotency_keys",
      {
        business_id: actor.businessId,
        operation: "godown_transfer",
        idempotency_key: body.operation,
      },
      { limit: 1 },
    );
  if (prior) {
    if (prior.request_hash !== hash)
      throw new AuthError(
        "Original transfer request changed.",
        409,
        "transfer_operation_changed",
      );
    if (prior.status === "committed") return prior.response_snapshot;
  }
  const [row] = await productionLimitedRows(
    "godown_transfers",
    {
      id: input.id,
      business_id: actor.businessId,
      company_entity_id: body.entity,
    },
    { limit: 1 },
  );
  const current = (row?.document || null) as Transfer | null;
  if (
    body.action === "discrepancy" &&
    body.discrepancy?.attachmentIds?.length
  ) {
    const ids = body.discrepancy.attachmentIds;
    if (
      !Array.isArray(ids) ||
      ids.length > 10 ||
      ids.some((id) => !UUID.test(id)) ||
      new Set(ids).size !== ids.length
    )
      throw new AuthError("Review discrepancy photos.", 400);
    const assets = await productionLimitedRows(
      "media_assets",
      { id: ids, business_group_id: actor.businessGroupId },
      { limit: 10 },
    );
    if (
      assets.length !== ids.length ||
      assets.some(
        (asset) =>
          asset.metadata?.productionTransfer !== input.id ||
          asset.metadata?.entity !== body.entity ||
          asset.metadata?.bucket !== "threadflo-production-private" ||
          asset.media_type !== "image",
      )
    )
      throw new AuthError("Photo is outside this original transfer.", 403);
  }
  if (current?.status === "draft" && current.createdBy !== actor.userId)
    throw new AuthError("Transfer unavailable.", 404);
  const receiving = ["arrive", "discrepancy", "write_off"].includes(body.action);
  const candidate = receiving ? current : input;
  if (
    !candidate ||
    !Array.isArray(candidate.lines) ||
    candidate.lines.length > 100 ||
    candidate.lines.some(
      (line) => !UUID.test(line.stockId || "") || !UUID.test(line.id || ""),
    )
  )
    throw new AuthError("Review transfer items.", 400);
  const locations = await productionLimitedRows(
    "inventory_locations",
    { company_entity_id: body.entity, id: [candidate.from, candidate.to] },
    { limit: 2 },
  );
  if (locations.length !== 2)
    throw new AuthError(
      "Choose source and destination in the current store.",
      400,
    );
  const stockIds = candidate.lines.map((line) =>
    receiving ? line.custodyId || "" : line.stockId,
  );
  if (stockIds.some((id) => !UUID.test(id)))
    throw new AuthError(
      "Transfer custody unavailable.",
      409,
      "transfer_not_committed",
    );
  const stocks = (await productionLimitedRows(
    "inventory_units",
    { id: stockIds, company_entity_id: body.entity },
    { limit: 100 },
  )) as Stock[];
  stocks.forEach((stock) => {
    stock.quantity = Number(stock.quantity);
  });
  if (!receiving) {
    const products = await productionLimitedRows(
      "products",
      {
        id: [...new Set(stocks.map((stock) => stock.product_id))],
        business_group_id: actor.businessGroupId,
      },
      { limit: 100 },
    );
    input.reference =
      current?.reference ||
      "TR/" + input.id.replaceAll("-", "").slice(-12).toUpperCase();
    input.lines = input.lines.map((line) => {
      const stock = stocks.find((stock) => stock.id === line.stockId),
        product = products.find((product) => product.id === stock?.product_id);
      if (!stock || !product)
        throw new AuthError(
          "Selected stock unavailable.",
          409,
          "transfer_not_committed",
        );
      return {
        ...line,
        productId: stock.product_id,
        name: product.title || "Item",
        code:
          businessDisplayCode(
            product.metadata?.business_product_code,
            product.internal_code,
            stock.sku,
          ) || "Code not set",
        unit: String(stock.metadata?.unit || "pcs"),
        received: 0,
      };
    });
  }
  let prepared;
  try {
    prepared = transferEffects(
      current,
      input,
      body.action,
      body.arrivals || [],
      stocks,
      actor.userId,
      body.operation,
      new Date().toISOString(),
      randomUUID,
      body.discrepancy,
      body.writeOff,
      body.action === "write_off" ? await productionActorName(actor) : undefined,
    );
  } catch (error) {
    throw new AuthError(
      (error as Error).message,
      409,
      "transfer_not_committed",
    );
  }
  const args = {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: body.entity,
    p_actor: actor.userId,
    p_id: input.id,
    p_revision: input.revision,
    p_operation: body.operation,
    p_hash: hash,
    p_document: prepared.document,
    p_effect: prepared.effect,
  };
  const local = productionLocalDB();
  try {
    if (body.action === "receive_now" || body.action === "discrepancy") {
      const version = local
        ? await local
            .query("select production_transfer_completion_version() version")
            .then((result) => result.rows[0].version)
            .catch(() => null)
        : await createSupabaseAdminClient()
            .rpc("production_transfer_completion_version")
            .then(({ data, error }) => (error ? null : data));
      if (version !== 1)
        throw new AuthError(
          "Transfer completion requires the approved transfer database update. Your draft is retained.",
          503,
        );
    }
    if (body.action === "write_off") {
      const version = local
        ? await local
            .query("select production_transfer_write_off_version() version")
            .then((result) => result.rows[0].version)
            .catch(() => null)
        : await createSupabaseAdminClient()
            .rpc("production_transfer_write_off_version")
            .then(({ data, error }) => (error ? null : data));
      if (version !== 1)
        throw new AuthError(
          "Writing off a missing piece needs the approved database update. Nothing was changed.",
          503,
          "transfer_not_committed",
        );
    }
    if (local)
      return (
        await local.query(
          "select commit_godown_transfer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) r",
          Object.values(args),
        )
      ).rows[0].r;
    const result = await createSupabaseAdminClient().rpc(
      "commit_godown_transfer",
      args,
    );
    if (result.error) throw result.error;
    return result.data;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    const code = (error as { code?: string }).code;
    throw new AuthError(
      isConflictCode(code)
        ? "Transfer or stock changed. Reload before confirming."
        : "Transfer save not confirmed. Retry the original request; migration 097 is required.",
      isConflictCode(code) ? 409 : 503,
      isConflictCode(code)
        ? (error as Error).message?.includes("operation_payload_changed")
          ? "transfer_operation_changed"
          : "transfer_not_committed"
        : undefined,
    );
  }
}
