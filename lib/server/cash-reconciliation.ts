import type { PoolClient } from "pg";
import { readCodPayout, type CodAllocation } from "@/lib/intelligence/cash-reconciliation/cod-payout";
import {
  caseEvidence, reconcileSettlement, settlementTransition, type Allocation, type CaseEvidence, type Credit,
} from "@/lib/intelligence/cash-reconciliation/settlement";
import { AuthError } from "./auth";
import { intelligenceLocalDB } from "./intelligence-database";
import { readRefundCaseReferences } from "./order-operations";
import { scope } from "./intelligence-workspace";
import type { OperationalActor } from "./operational/authz";

type Batch = {
  id: string; settlement_reference: string | null; provider_account: string;
  courier_remittance: string | null; courier_allocation_report: boolean; bank_account: string;
  currency: "INR"; reported_at: string | null; reference_matches: number;
};
type Case = { id: string; status: "open" | "resolved" };
type CaseEvent = {
  revision: number; event: "opened" | "resolved" | "reopened"; evidence: CaseEvidence; recorded_at: string;
};

export function cashFixturesEnabled() {
  return process.env.NODE_ENV !== "production" &&
    process.env.THREADFLO_CASH_RECONCILIATION_FIXTURES === "1" && Boolean(intelligenceLocalDB());
}

export async function cashDatabase(actor: OperationalActor, entity: string) {
  if (!cashFixturesEnabled() || !actor.isDemo) throw new AuthError("Cash reconciliation is unavailable.", 404);
  await scope(actor, entity, "finance");
  return intelligenceLocalDB()!;
}

export async function listSettlementBatches(actor: OperationalActor, entity: string) {
  const pool = await cashDatabase(actor, entity);
  const result = await pool.query<Pick<Batch, "id" | "settlement_reference" | "provider_account" | "reported_at" | "courier_remittance">>(
    `select id, settlement_reference, provider_account, reported_at, courier_remittance from cash_fixture.batches
     where business_id=$1 and entity_id=$2 order by reported_at desc nulls last, id`, [actor.businessId, entity],
  );
  return result.rows;
}

export async function lockCashEvidence(client: PoolClient, business: string, entity: string) {
  await client.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`cash-reconciliation:${business}:${entity}`]);
}

async function readBatch(client: PoolClient, business: string, entity: string, batchId: string | null, caseId: string | null) {
  const { rows: [batch] } = await client.query<Batch>(
    `select b.*, (select count(*)::int from cash_fixture.batches candidate
       where (candidate.business_id, candidate.entity_id, candidate.provider_account, candidate.bank_account,
              candidate.currency, candidate.settlement_reference) =
             (b.business_id, b.entity_id, b.provider_account, b.bank_account, b.currency, b.settlement_reference)
     ) as reference_matches
     from cash_fixture.batches b
     where b.business_id=$1 and b.entity_id=$2 and b.id=coalesce($3::uuid,
       (select batch_id from cash_fixture.cases where business_id=$1 and entity_id=$2 and id=$4))`,
    [business, entity, batchId, caseId],
  );
  if (!batch) throw new AuthError("Settlement or case unavailable in this store.", 404);
  const key = [business, entity, batch.id];
  const { rows: allocations } = await client.query<Allocation>(
    `select kind, source_reference, amount_paise, order_id from cash_fixture.allocations
     where business_id=$1 and entity_id=$2 and batch_id=$3 order by kind, source_reference`, key,
  );
  const codRows = batch.courier_remittance && !batch.courier_allocation_report ? (await client.query<{
    order_reference: string; collected_paise: string; deduction_paise: string; import_digest: string; import_name: string | null; import_line: number;
  }>(`select order_reference,collected_paise,deduction_paise,import_digest,import_name,import_line from cash_fixture.cod_lines
       where business_id=$1 and entity_id=$2 and batch_id=$3 order by order_reference`, key)).rows : [];
  for (const row of codRows) {
    allocations.push({ kind: "capture", source_reference: row.order_reference, amount_paise: row.collected_paise, order_id: null });
    if (row.deduction_paise !== "0") allocations.push({ kind: "fee", source_reference: row.order_reference, amount_paise: row.deduction_paise, order_id: null });
  }
  const payout = batch.courier_allocation_report ? readCodPayout(batch.id, (await client.query<CodAllocation>(
    `select a.batch_id,b.courier_remittance as remittance,a.allocation_id,a.shipment_reference,
       a.collected_paise,a.awaiting_paise,a.deduction_paise,a.remittance_amount_paise,
       a.payout_status,a.processed_at,a.bank_reference,a.import_digest,a.import_line,a.import_name,
       prior.evidence as prior_pending
     from cash_fixture.cod_allocations a
     join cash_fixture.batches b on (b.business_id,b.entity_id,b.id)=(a.business_id,a.entity_id,a.batch_id)
     left join cash_fixture.cod_pending_observations prior
       on (prior.business_id,prior.entity_id,prior.provider_account,prior.allocation_id)=
          (a.business_id,a.entity_id,a.provider_account,a.allocation_id)
     where a.business_id=$1 and a.entity_id=$2 and a.provider_account=$4
       and a.shipment_reference in (select shipment_reference from cash_fixture.cod_allocations
         where business_id=$1 and entity_id=$2 and batch_id=$3)
     order by a.shipment_reference,a.allocation_id`, [...key, batch.provider_account],
  )).rows) : null;
  if (!payout && !allocations.some(line => line.kind === "capture"))
    throw new AuthError("The settlement has no captured-payment evidence yet.", 409);
  const { rows: credits } = await client.query<Credit>(
    `select c.statement_record, c.settlement_reference, c.amount_paise, c.booked_at, c.correction_batch_id,
       c.import_digest, c.import_name, c.import_line, l.batch_id as verified_batch_id, l.source_reference as link_reference
     from cash_fixture.bank_credits c
     left join cash_fixture.credit_links l using (business_id, entity_id, bank_account, statement_record)
     where c.business_id=$1 and c.entity_id=$2 and c.bank_account=$4 and c.provider_account=$5 and c.currency=$6
       and (l.batch_id=$3 or c.correction_batch_id=$3 or (c.correction_batch_id is null and
         (c.settlement_reference=$7 or (c.import_digest is null and not exists (
           select from cash_fixture.batches other where
           (other.business_id, other.entity_id, other.bank_account, other.provider_account,
            other.currency, other.settlement_reference) =
           (c.business_id, c.entity_id, c.bank_account, c.provider_account, c.currency, c.settlement_reference)
         )))))
     order by booked_at, statement_record`,
    [...key, batch.bank_account, batch.provider_account, batch.currency, batch.settlement_reference],
  );
  const { rows: [item] } = await client.query<Case>(
    "select id, status from cash_fixture.cases where business_id=$1 and entity_id=$2 and batch_id=$3", key,
  );
  return { batch, key, allocations, codRows, payout, check: reconcileSettlement(batch, allocations, credits, payout ?? undefined), item };
}

async function recordCheck(client: PoolClient, data: Awaited<ReturnType<typeof readBatch>>, user: string) {
  const { check, key, payout } = data;
  let { item } = data;
  const event = settlementTransition(item?.status, check.status);
  if (!event) return item;
  const status = event === "resolved" ? "resolved" : "open";
  if (!item) {
    const result = await client.query<Case>(
      "insert into cash_fixture.cases (business_id, entity_id, batch_id, status) values ($1,$2,$3,$4) returning id, status",
      [...key, status],
    );
    item = result.rows[0];
  } else {
    await client.query("update cash_fixture.cases set status=$4 where business_id=$1 and entity_id=$2 and batch_id=$3", [...key, status]);
    item = { ...item, status };
  }
  await client.query(
    `insert into cash_fixture.case_events (business_id,entity_id,case_id,revision,event,actor_id,evidence)
     select $1,$2,$3,coalesce(max(revision),0)+1,$4,$5,$6 from cash_fixture.case_events
     where business_id=$1 and entity_id=$2 and case_id=$3`,
    [key[0], key[1], item.id, event, user, {
      ...caseEvidence(check),
      ...(payout ? { courierAllocations: payout.installments } : {}),
    } satisfies CaseEvidence],
  );
  return item;
}

export async function settlementDetail(
  actor: OperationalActor, entity: string, selection: { batch: string } | { caseId: string }, monitor = false,
) {
  const pool = await cashDatabase(actor, entity);
  const client = await pool.connect();
  let detail;
  try {
    await client.query(monitor ? "begin" : "begin isolation level repeatable read read only");
    if (monitor) {
      // The fixture importer uses the same scope lock. A concurrent check or import cannot race a case transition.
      await lockCashEvidence(client, actor.businessId, entity);
    }
    const data = await readBatch(
      client, actor.businessId, entity, "batch" in selection ? selection.batch : null,
      "caseId" in selection ? selection.caseId : null,
    );
    const item = (monitor ? await recordCheck(client, data, actor.userId) : data.item) ?? null;
    const events = item ? (await client.query<CaseEvent>(
      `select revision,event,evidence,recorded_at from cash_fixture.case_events
       where business_id=$1 and entity_id=$2 and case_id=$3 order by revision`, [actor.businessId, entity, item.id],
    )).rows : [];
    await client.query("commit");
    detail = { batch: data.batch, codRows: data.codRows, payout: data.payout, allocations: data.allocations, check: data.check, case: item, events };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
  const orderIds = detail.allocations.flatMap(line => line.order_id ? [line.order_id] : []);
  const refundCases = await readRefundCaseReferences(actor, entity, orderIds);
  const caseByOrder = new Map(refundCases.map(item => [item.orderId, item.caseId]));
  return {
    ...detail,
    allocations: detail.allocations.map(({ order_id, ...line }) => ({
      ...line, refundCaseId: order_id ? caseByOrder.get(order_id) ?? null : null,
    })),
  };
}
