import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  parseCashFile,
  type BankRow,
  type CodRow,
  type ImportKind,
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
const conflict = (line: number) =>
  new AuthError(`Row ${line} conflicts with existing evidence. The file was rolled back.`, 409);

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

async function saveCod(
  client: PoolClient,
  key: ScopeKey,
  row: CodRow,
  digest: string,
  name: string | null,
): Promise<ImportResult> {
  const source = [...key, row.bank, row.provider, row.remittance];
  await client.query(
    `insert into cash_fixture.batches
     (business_id,entity_id,bank_account,provider_account,courier_remittance,settlement_reference,reported_at,id,currency)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'INR') on conflict do nothing`,
    [...source, row.reference, row.date, randomUUID()],
  );
  // A replay must preserve routing, settlement reference and report date for the courier's ID.
  const batch = (
    await client.query<{ id: string }>(
      `select id from cash_fixture.batches where business_id=$1 and entity_id=$2 and bank_account=$3 and provider_account=$4
     and courier_remittance=$5 and settlement_reference=$6 and reported_at=$7`,
      [...source, row.reference, row.date],
    )
  ).rows[0];
  if (!batch) throw conflict(row.line);
  const elsewhere = await client.query(
    `select 1 from cash_fixture.cod_lines l join cash_fixture.batches b on
     (l.business_id,l.entity_id,l.batch_id)=(b.business_id,b.entity_id,b.id)
     where l.business_id=$1 and l.entity_id=$2 and b.provider_account=$3 and l.order_reference=$4 and b.id<>$5`,
    [...key, row.provider, row.order, batch.id],
  );
  if (elsewhere.rowCount) throw conflict(row.line);
  const id = [...key, batch.id, row.order];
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
    batch: batch.id,
    status: "Courier-reported collection",
  };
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
) {
  const pool = await cashDatabase(actor, entity);
  const name =
    filename
      .split(/[\\/]/)
      .at(-1)
      ?.replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 120) || null;
  const rows = parseCashFile(kind, csv);
  const digest = createHash("sha256").update(csv).digest("hex");
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockCashEvidence(client, actor.businessId, entity);
    const key: ScopeKey = [actor.businessId, entity];
    const results: ImportResult[] = [];
    for (const row of rows)
      results.push(
        row.kind === "bank"
          ? await saveBank(client, key, row, digest, name)
          : await saveCod(client, key, row, digest, name),
      );
    await client.query("commit");
    return { digest, results };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
