import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { CodObservation } from "../intelligence/cash-reconciliation/cod-payout";
import {
  parseCashFile,
  type BankRow,
  type CodRow,
  type CodAllocationRow,
  type ImportKind,
  type ReportScope,
} from "../intelligence/cash-reconciliation/import-format";
import { AuthError } from "./auth";
import { cashDatabase, lockCashEvidence } from "./cash-reconciliation";
import type { OperationalActor } from "./operational/authz";

type ScopeKey = [string, string];
export type ImportResult = {
  line: number;
  reference: string;
  added: boolean;
  batch: string | null;
  status: string;
};
const conflict = (line: number, reason = "conflicts with existing evidence") =>
  new AuthError(`Row ${line} ${reason}. The file was rolled back.`, 409);

async function saveBank(
  client: PoolClient,
  key: ScopeKey,
  row: BankRow,
  digest: string,
  name: string | null,
): Promise<ImportResult> {
  const id = [...key, row.bank, row.record];
  const saved = await client.query(
    `insert into cash_fixture.bank_credits
     (business_id,entity_id,bank_account,statement_record,provider_account,settlement_reference,currency,booked_at,amount_paise,import_digest,import_line,imported_at,import_name)
     values ($1,$2,$3,$4,$5,$6,'INR',$7,$8,$9,$10,now(),$11) on conflict do nothing`,
    [...id, row.provider, row.reference, row.date, row.credit, digest, row.line, name],
  );
  const exact = await client.query(
    `select 1 from cash_fixture.bank_credits where business_id=$1 and entity_id=$2 and bank_account=$3 and statement_record=$4
     and provider_account=$5 and settlement_reference=$6 and currency='INR' and booked_at=$7 and amount_paise=$8`,
    [...id, row.provider, row.reference, row.date, row.credit],
  );
  if (!exact.rowCount) throw conflict(row.line);
  if (!saved.rowCount)
    await client.query(
      `update cash_fixture.bank_credits set import_digest=$5,import_line=$6,imported_at=now(),import_name=$7
     where business_id=$1 and entity_id=$2 and bank_account=$3 and statement_record=$4 and import_digest is null`,
      [...id, digest, row.line, name],
    );
  const [review] = await bankReview(client, key, row.bank, row.record);
  return {
    line: row.line,
    reference: row.record,
    added: Boolean(saved.rowCount),
    batch: review.batch,
    status: review.status,
  };
}

async function saveCodBatch(client: PoolClient, key: ScopeKey, row: CodRow | CodAllocationRow) {
  const isReport = row.kind === "cod_allocations";
  // Planned allocations can carry reference claims, but only a completed payout supplies a bank match key.
  const reference = isReport && row.status !== "completed" ? null : row.reference;
  const date = isReport && row.status !== "completed" ? null : row.date;
  const scope = [...key, row.provider, row.remittance];
  await client.query(
    `insert into cash_fixture.batches
     (business_id,entity_id,provider_account,courier_remittance,bank_account,settlement_reference,reported_at,id,currency,courier_allocation_report)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'INR',$9) on conflict do nothing`,
    [...scope, row.bank, reference, date, randomUUID(), isReport],
  );
  const { rows: [batch] } = await client.query<{
    id: string; bank_account: string; settlement_reference: string | null;
    reported_at: string | null; courier_allocation_report: boolean;
  }>(
    `select id,bank_account,settlement_reference,reported_at,courier_allocation_report from cash_fixture.batches
     where business_id=$1 and entity_id=$2 and provider_account=$3 and courier_remittance=$4`, scope,
  );
  if (!batch || batch.courier_allocation_report !== isReport) throw conflict(row.line);
  if (batch.bank_account !== row.bank) throw conflict(row.line, "changes the bank route for this remittance");
  // Legacy files carry exact batch facts. Allocation rows may omit a date or reference that another row supplies.
  if (batch.settlement_reference !== reference && (!isReport || (batch.settlement_reference && reference)))
    throw conflict(row.line, "changes the bank reference for this remittance");
  if (batch.reported_at !== date && (!isReport || (batch.reported_at && date))) throw conflict(row.line);
  if (isReport && ((!batch.settlement_reference && reference) || (!batch.reported_at && date))) {
    await client.query(
      `update cash_fixture.batches set settlement_reference=coalesce(settlement_reference,$4),reported_at=coalesce(reported_at,$5)
       where business_id=$1 and entity_id=$2 and id=$3`, [...key, batch.id, reference, date],
    );
  }
  return batch.id;
}

async function saveCod(
  client: PoolClient,
  key: ScopeKey,
  row: CodRow,
  digest: string,
  name: string | null,
): Promise<ImportResult> {
  const batch = await saveCodBatch(client, key, row);
  const elsewhere = await client.query(
    `select 1 from cash_fixture.cod_lines l join cash_fixture.batches b on
     (l.business_id,l.entity_id,l.batch_id)=(b.business_id,b.entity_id,b.id)
     where l.business_id=$1 and l.entity_id=$2 and b.provider_account=$3 and l.order_reference=$4 and b.id<>$5`,
    [...key, row.provider, row.order, batch],
  );
  if (elsewhere.rowCount) throw conflict(row.line);
  const id = [...key, batch, row.order];
  const amounts = [...id, row.collected, row.deduction];
  const saved = await client.query(
    `insert into cash_fixture.cod_lines (business_id,entity_id,batch_id,order_reference,collected_paise,deduction_paise,import_digest,import_line,import_name)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing`,
    [...amounts, digest, row.line, name],
  );
  if (
    !saved.rowCount &&
    !(
      await client.query(
        `select 1 from cash_fixture.cod_lines where business_id=$1 and entity_id=$2 and batch_id=$3 and order_reference=$4
     and collected_paise=$5 and deduction_paise=$6`,
        amounts,
      )
    ).rowCount
  )
    throw conflict(row.line);
  return {
    line: row.line,
    reference: row.order,
    added: Boolean(saved.rowCount),
    batch,
    status: "Courier-reported collection",
  };
}

const observationFields = [
  "collected_paise", "awaiting_paise", "deduction_paise", "remittance_amount_paise",
  "payout_status", "processed_at", "bank_reference",
] as const satisfies readonly (keyof CodObservation)[];

function sameObservation(left: CodObservation, right: CodObservation) {
  return observationFields.every(field => left[field] === right[field]);
}

// Installment facts, excluding the shipment-level balance a later export may restate.
function sameInstallment(left: CodObservation, right: CodObservation) {
  return (["deduction_paise", "remittance_amount_paise", "payout_status", "processed_at", "bank_reference"] as const)
    .every(field => left[field] === right[field]) &&
    (left.collected_paise === null || right.collected_paise === null || left.collected_paise === right.collected_paise);
}

async function savePendingObservation(client: PoolClient, id: string[], observation: CodObservation) {
  const {
    collected_paise, awaiting_paise, deduction_paise, remittance_amount_paise,
    payout_status, processed_at, bank_reference, import_digest, import_line, import_name,
  } = observation;
  // Copy only observation fields; row identity remains in the foreign key.
  await client.query(
    `insert into cash_fixture.cod_pending_observations (business_id,entity_id,provider_account,allocation_id,evidence)
     values ($1,$2,$3,$4,$5)`,
    [...id, { collected_paise, awaiting_paise, deduction_paise, remittance_amount_paise,
      payout_status, processed_at, bank_reference, import_digest, import_line, import_name }],
  );
}

async function saveCodAllocation(
  client: PoolClient,
  key: ScopeKey,
  row: CodAllocationRow,
  digest: string,
  name: string | null,
): Promise<ImportResult> {
  const batch = await saveCodBatch(client, key, row);
  const id = [...key, row.provider, row.allocation];
  const incoming: CodObservation = {
    collected_paise: row.collected, awaiting_paise: row.awaiting, deduction_paise: row.deduction,
    remittance_amount_paise: row.remittanceAmount, payout_status: row.status, processed_at: row.date,
    bank_reference: row.reference, import_digest: digest, import_line: row.line, import_name: name,
  };
  const { rows: [current] } = await client.query<CodObservation & {
    batch_id: string; shipment_reference: string; prior_pending: CodObservation | null;
  }>(
    `select a.batch_id,a.shipment_reference,a.collected_paise,a.awaiting_paise,a.deduction_paise,a.remittance_amount_paise,
       a.payout_status,a.processed_at,a.bank_reference,a.import_digest,a.import_line,a.import_name,prior.evidence as prior_pending
     from cash_fixture.cod_allocations a
     left join cash_fixture.cod_pending_observations prior using (business_id,entity_id,provider_account,allocation_id)
     where a.business_id=$1 and a.entity_id=$2 and a.provider_account=$3 and a.allocation_id=$4`, id,
  );
  const status = row.status === "completed" ? "Courier-reported completed payout"
    : row.status === "pending" ? "Planned payout" : "Payout status unknown";
  const result = { line: row.line, reference: row.allocation, batch, status };
  if (current) {
    if (current.batch_id !== batch || current.shipment_reference !== row.shipment)
      throw conflict(row.line, "reuses this allocation ID for another shipment or remittance");
    if (sameObservation(current, incoming)) return { ...result, added: false };
    if (current.collected_paise !== null && row.collected !== null && current.collected_paise !== row.collected)
      throw conflict(row.line, "changes the original collection for this allocation");

    // Overlapping exports repeat an installment in the same state with the shipment's balance at export time.
    // Keep the first evidence for that state; the shipment balance is read from the latest dated completion.
    if (current.payout_status === row.status && sameInstallment(current, incoming))
      return { ...result, added: false, status: "Repeated in a later export · first evidence kept" };

    // Only pending -> completed advances the current record. File arrival order is irrelevant.
    if (current.payout_status === "completed" && row.status === "pending") {
      if (current.prior_pending && !sameObservation(current.prior_pending, incoming)) throw conflict(row.line);
      if (!current.prior_pending) await savePendingObservation(client, id, incoming);
      return { ...result, added: !current.prior_pending, status: "Earlier pending report · payout already completed" };
    }
    if (current.payout_status === "completed" && row.status === "completed" &&
      (current.remittance_amount_paise !== row.remittanceAmount || current.bank_reference !== row.reference))
      throw conflict(row.line, "contradicts the completed payout amount or bank reference for this allocation");
    if (current.payout_status !== "pending" || row.status !== "completed") throw conflict(row.line);
    await savePendingObservation(client, id, current);
  }

  await client.query(
    `insert into cash_fixture.cod_allocations
     (business_id,entity_id,provider_account,allocation_id,batch_id,shipment_reference,collected_paise,awaiting_paise,
      deduction_paise,remittance_amount_paise,payout_status,processed_at,bank_reference,import_digest,import_line,import_name)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     on conflict (business_id,entity_id,provider_account,allocation_id) do update set
       collected_paise=excluded.collected_paise, awaiting_paise=excluded.awaiting_paise,
       deduction_paise=excluded.deduction_paise, remittance_amount_paise=excluded.remittance_amount_paise,
       payout_status=excluded.payout_status, processed_at=excluded.processed_at, bank_reference=excluded.bank_reference,
       import_digest=excluded.import_digest, import_line=excluded.import_line, import_name=excluded.import_name`,
    [...id, batch, row.shipment, ...observationFields.map(field => incoming[field]), digest, row.line, name],
  );
  return { ...result, added: true };
}

type BankReview = {
  bank_account: string;
  statement_record: string;
  amount_paise: string;
  import_digest: string;
  import_name: string | null;
  import_line: number;
  batch: string | null;
  status: string;
};

async function bankReview(client: PoolClient, key: ScopeKey, bank: string | null, record: string | null) {
  const { rows } = await client.query<
    Omit<BankReview, "batch" | "status"> & {
      candidates: string[];
      correction_batch_id: string | null;
      verified: string | null;
    }
  >(
    `select c.bank_account,c.statement_record,c.amount_paise,c.import_digest,c.import_name,c.import_line,c.correction_batch_id,l.batch_id as verified,
       array(select b.id from cash_fixture.batches b where
         (b.business_id,b.entity_id,b.bank_account,b.provider_account,b.currency,b.settlement_reference)=
         (c.business_id,c.entity_id,c.bank_account,c.provider_account,c.currency,c.settlement_reference)) as candidates
     from cash_fixture.bank_credits c left join cash_fixture.credit_links l using (business_id,entity_id,bank_account,statement_record)
     where c.business_id=$1 and c.entity_id=$2 and c.import_digest is not null
       and ($3::text is null or (c.bank_account=$3 and c.statement_record=$4))
     order by c.imported_at desc,c.bank_account,c.statement_record limit 200`,
    [...key, bank, record],
  );
  return rows.map(({ candidates, correction_batch_id, verified, ...row }) => {
    const owner = verified ?? correction_batch_id;
    const conflicting = verified && correction_batch_id && verified !== correction_batch_id;
    const batch = owner
      ? !conflicting && candidates.includes(owner)
        ? owner
        : null
      : candidates.length === 1
        ? candidates[0]
        : null;
    const status = batch
      ? "Linked bank credit"
      : owner || candidates.length
        ? "Reference needs review"
        : "No matching settlement";
    return { ...row, batch, status };
  });
}

export async function recentBankEvidence(actor: OperationalActor, entity: string) {
  const client = await (await cashDatabase(actor, entity)).connect();
  try {
    return await bankReview(client, [actor.businessId, entity], null, null);
  } finally {
    client.release();
  }
}

export async function importCashFile(
  actor: OperationalActor,
  entity: string,
  kind: ImportKind,
  csv: string,
  filename = "",
  accounts?: ReportScope,
) {
  const pool = await cashDatabase(actor, entity);
  const name =
    filename
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 120) || null;
  const rows = parseCashFile(kind, csv, accounts);
  const digest = createHash("sha256").update(csv).digest("hex");
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockCashEvidence(client, actor.businessId, entity);
    const key: ScopeKey = [actor.businessId, entity];
    const results: ImportResult[] = [];
    for (const row of rows) {
      switch (row.kind) {
        case "bank": results.push(await saveBank(client, key, row, digest, name)); break;
        case "cod": results.push(await saveCod(client, key, row, digest, name)); break;
        case "cod_allocations": results.push(await saveCodAllocation(client, key, row, digest, name)); break;
      }
    }
    await client.query("commit");
    return { digest, results };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
