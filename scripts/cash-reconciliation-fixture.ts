import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import { lockCashEvidence } from "../lib/server/cash-reconciliation";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { observeOrder } from "../lib/server/order-operations";
import { entity, otherEntity, owner, returned, seedOrders } from "./order-operations-fixture";

const id = (n: number) => `64000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const primaryBatch = id(1);
export const otherBatch = id(2);
export const ambiguousBatch = id(3);
export const batchReference = "SET-PALITU-104";
export const ambiguousReference = "SET-AMBIGUOUS-105";
const provider = "Demo gateway";
const bank = "Demo INR account";
const reportedAt = "2026-12-07";

const creditSources = {
  initial: { record: "BANK-001", reference: batchReference, paise: "865000", date: "2026-12-07" },
  unrelated: { record: "BANK-002", reference: "OTHER-SETTLEMENT-812", paise: "10000", date: "2026-12-08" },
  correction: { record: "BANK-003", reference: batchReference, paise: "10000", date: "2026-12-09" },
  ambiguous: { record: "BANK-004", reference: ambiguousReference, paise: "875000", date: "2026-12-09" },
};
export type CreditSource = keyof typeof creditSources;

/** Replay the same bank statement record, preserving its identity and contents. */
export async function importCredit(pool: Pool, source: CreditSource, store = entity) {
  const credit = creditSources[source];
  const correctionBatch = source === "correction" ? (store === entity ? primaryBatch : otherBatch) : null;
  const key = [owner.businessId, store, bank, credit.record];
  const client = await pool.connect();
  try {
    await client.query("begin");
    await lockCashEvidence(client, owner.businessId, store);
    await client.query(
      `insert into cash_fixture.bank_credits
       (business_id,entity_id,bank_account,statement_record,provider_account,settlement_reference,currency,amount_paise,booked_at,correction_batch_id)
       values ($1,$2,$3,$4,$5,$6,'INR',$7,$8,$9) on conflict do nothing`,
      [...key, provider, credit.reference, credit.paise, credit.date, correctionBatch],
    );
    const { rows: [previous] } = await client.query(
      `select provider_account,settlement_reference,amount_paise,booked_at,correction_batch_id from cash_fixture.bank_credits
       where business_id=$1 and entity_id=$2 and bank_account=$3 and statement_record=$4`, key,
    );
    if (previous.provider_account !== provider || previous.settlement_reference !== credit.reference ||
      previous.amount_paise !== credit.paise || previous.booked_at !== credit.date || previous.correction_batch_id !== correctionBatch)
      throw new Error(`Conflicting contents for statement record ${credit.record}`);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

async function seed(pool: Pool) {
  await seedOrders(pool);
  await pool.query("update company_entities set name=$2 where id=$1", [entity, "Palitu (synthetic)"]);
  await pool.query("update company_entities set name=$2 where id=$1", [otherEntity, "Second store (synthetic)"]);
  await observeOrder(owner, entity, returned);
  await pool.query(await readFile(new URL("./cash-reconciliation-fixtures.sql", import.meta.url), "utf8"));
  for (const [store, batch, reference] of [
    [entity, primaryBatch, batchReference], [otherEntity, otherBatch, batchReference],
    [entity, ambiguousBatch, ambiguousReference], [entity, id(4), ambiguousReference],
  ]) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await lockCashEvidence(client, owner.businessId, store);
      const key = [owner.businessId, store, batch];
      await client.query(
        `insert into cash_fixture.batches (business_id,entity_id,id,settlement_reference,provider_account,bank_account,currency,reported_at)
         values ($1,$2,$3,$4,$5,$6,'INR',$7) on conflict do nothing`,
        [...key, reference, provider, bank, reportedAt],
      );
      await client.query(
        `insert into cash_fixture.allocations (business_id,entity_id,batch_id,kind,source_reference,amount_paise,order_id)
         values ($1,$2,$3,'capture','PAY-104A',600000,null),
                ($1,$2,$3,'capture','PAY-104B',400000,null),
                ($1,$2,$3,'fee','FEE-104',25000,null),
                ($1,$2,$3,'refund','REFUND-104',100000,$4)
         on conflict do nothing`, [...key, batch === primaryBatch ? returned : null],
      );
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
  await importCredit(pool, "initial", otherEntity);
  await importCredit(pool, "correction", otherEntity);
  await importCredit(pool, "ambiguous");
}

async function main() {
  const pool = intelligenceLocalDB();
  if (!pool || process.env.THREADFLO_CASH_RECONCILIATION_FIXTURES !== "1" ||
    process.env.THREADFLO_ORDER_OPERATIONS_FIXTURES !== "1") {
    throw new Error("Enable Cash and Order Operations fixtures and set the isolated loopback Intelligence database.");
  }
  const command = process.argv[2];
  if (command === "seed") await seed(pool);
  else if (command && Object.hasOwn(creditSources, command)) await importCredit(pool, command as CreditSource);
  else throw new Error("Choose seed, initial, unrelated, correction or ambiguous.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeIntelligenceDB);
}
