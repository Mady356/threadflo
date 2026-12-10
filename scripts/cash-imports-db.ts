import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { csvHeaders } from "../lib/intelligence/cash-reconciliation/import-format";
import { importCashFile, recentBankEvidence } from "../lib/server/cash-imports";
import { listSettlementBatches, settlementDetail } from "../lib/server/cash-reconciliation";
import { closeIntelligenceDB } from "../lib/server/intelligence-database";
import { owner, entity, otherEntity } from "./order-operations-fixture";

export async function exerciseCashImports() {
  const bank = "Synthetic " + randomUUID();
  const courier = "Courier " + randomUUID();
  const account = bank + "," + courier;
  const bankFile = (rows: string[]) => [csvHeaders.bank, ...rows.map((r) => account + "," + r)].join("\r\n");
  const codFile = (rows: string[]) => [csvHeaders.cod, ...rows.map((r) => account + "," + r)].join("\n");
  const statement = bankFile(["DEPOSIT,REF,2026-12-10,900", "NOREF,,2026-12-10,20"]);
  const remittance = codFile(["REM,REF,2026-12-10,ORDER-A,600,25", "REM,REF,2026-12-10,ORDER-B,400,25"]);
  const imports = await Promise.all([
    importCashFile(owner, entity, "bank", statement),
    importCashFile(owner, entity, "bank", statement),
  ]);
  assert.equal(imports.flatMap((r) => r.results.filter((x) => x.added)).length, 2);
  assert.ok(imports.every((r) => r.results.every((x) => x.status === "No matching settlement")));
  const receipt = await importCashFile(owner, entity, "cod", remittance);
  const batch = receipt.results[0].batch!;
  const first = await settlementDetail(owner, entity, { batch }, true);
  assert.equal(first.check.expectedPaise, "95000");
  assert.equal(first.check.actualPaise, "90000");
  assert.equal(first.check.differencePaise, "5000");
  assert.equal(first.case?.status, "open");
  assert.deepEqual(
    first.codRows.map((r) => [r.order_reference, r.import_line, r.import_digest]),
    [
      ["ORDER-A", 2, receipt.digest],
      ["ORDER-B", 3, receipt.digest],
    ],
  );
  const replay = await importCashFile(owner, entity, "cod", remittance + "\n");
  assert.ok(replay.results.every((r) => !r.added && r.batch === batch));
  const bad = bankFile(["ROLLED-BACK,REF,2026-12-10,50", "DEPOSIT,REF,2026-12-10,901"]);
  await assert.rejects(importCashFile(owner, entity, "bank", bad), { status: 409 });
  const rows = (await recentBankEvidence(owner, entity)).filter((r) => r.bank_account === bank);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.statement_record === "DEPOSIT")?.batch, batch);
  assert.equal(rows.find((r) => r.statement_record === "NOREF")?.batch, null);
  await assert.rejects(importCashFile(owner, entity, "cod", codFile(["REM,REF,2026-12-10,ORDER-B,410,25"])), {
    status: 409,
  });
  await assert.rejects(importCashFile(owner, entity, "cod", codFile(["OTHER,REF,2026-12-10,ORDER-B,400,25"])), {
    status: 409,
  });
  const movedBank = [csvHeaders.cod,
    `Other bank,${courier},ROLLBACK,NEW-REF,2026-12-10,NEW-ORDER,25,0`,
    `Other bank,${courier},REM,OTHER-REF,2026-12-10,DISJOINT-ORDER,100,0`,
  ].join("\n");
  await assert.rejects(importCashFile(owner, entity, "cod", movedBank), { status: 409 });
  const courierBatches = (await listSettlementBatches(owner, entity)).filter((row) => row.provider_account === courier);
  assert.deepEqual(courierBatches.map((row) => [row.id, row.courier_remittance]), [[batch, "REM"]]);
  const otherCourier = await importCashFile(owner, entity, "cod", [
    csvHeaders.cod, `${bank},Other ${courier},REM,REF,2026-12-10,ORDER-B,100,0`,
  ].join("\n"));
  assert.equal(otherCourier.results[0].added, true);
  assert.notEqual(otherCourier.results[0].batch, batch);
  const correction = await importCashFile(owner, entity, "bank", bankFile(["CORRECTION,REF,2026-12-10,50"]));
  const resolved = await settlementDetail(owner, entity, { batch }, true);
  assert.deepEqual(
    resolved.events.map((r) => r.event),
    ["opened", "resolved"],
  );
  assert.equal(resolved.case?.id, first.case?.id);
  assert.equal(resolved.check.differencePaise, "0");
  assert.equal(
    resolved.check.linked.find((c) => c.statement_record === "CORRECTION")?.import_digest,
    correction.digest,
  );
  const collision = await importCashFile(owner, entity, "cod", codFile(["SECOND,REF,2026-12-10,ORDER-C,50,0"]));
  assert.notEqual(collision.results[0].batch, batch);
  const contested = await settlementDetail(owner, entity, { batch }, true);
  assert.equal(contested.check.status, "reference_review");
  assert.equal(contested.case?.status, "open");
  assert.equal(contested.check.actualPaise, null);
  assert.equal(
    (await recentBankEvidence(owner, entity)).find(
      (r) => r.bank_account === bank && r.statement_record === "DEPOSIT",
    )?.status,
    "Reference needs review",
  );
  assert.ok(!(await recentBankEvidence(owner, otherEntity)).some((r) => r.bank_account === bank));
  await assert.rejects(settlementDetail(owner, otherEntity, { batch }), { status: 404 });
  return { batch, events: contested.events.map((r) => r.event) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  exerciseCashImports()
    .then(console.log)
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(closeIntelligenceDB);
}
