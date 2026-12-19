import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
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

async function exercisePartialCod() {
  const csv = await readFile(new URL("./research/fixtures/logistics/reports/cod-remittance.csv", import.meta.url), "utf8");
  const [header, paid, pending] = csv.trimEnd().split(/\r?\n/);
  const accountScope = () => ({ bank: `Synthetic INR ${randomUUID()}`, provider: `Courier ${randomUUID()}` });
  const report = (accounts: ReturnType<typeof accountScope>, content: string) =>
    importCashFile(owner, entity, "cod_allocations", content, "cod-remittance.csv", accounts);
  function bankFile(accounts: ReturnType<typeof accountScope>, id: string, value: string) {
    return importCashFile(owner, entity, "bank", csvHeaders.bank + "\n" +
      `${accounts.bank},${accounts.provider},${id},SYN-UTR-01,2026-11-10,${value}`, "bank.csv");
  }
  const accounts = accountScope();
  const first = await report(accounts, csv);
  const [completedBatch, plannedBatch] = first.results.map(row => row.batch!);
  assert.notEqual(completedBatch, plannedBatch);
  assert.equal((await bankFile(accounts, "PAID", "980")).results[0].batch, completedBatch);
  const matched = await settlementDetail(owner, entity, { batch: completedBatch }, true);
  assert.deepEqual(
    [matched.check.expectedPaise, matched.check.actualPaise, matched.check.differencePaise, matched.payout?.awaitingPaise, matched.payout?.collectedPaise],
    ["98000", "98000", "0", "50000", "150000"],
  );
  assert.equal(matched.case, null);
  assert.equal(matched.payout?.shipments.length, 1);
  assert.deepEqual(matched.payout?.shipments[0].allocations.map(row => [row.allocation_id, row.import_line, row.import_digest]), [
    ["SYN-COD-ALLOC-01", 2, first.digest], ["SYN-COD-ALLOC-02", 3, first.digest],
  ]);
  const planned = await settlementDetail(owner, entity, { batch: plannedBatch }, true);
  assert.deepEqual(
    [planned.check.status, planned.check.expectedPaise, planned.check.actualPaise, planned.check.differencePaise,
      planned.payout?.awaitingPaise, planned.payout?.collectedPaise, planned.payout?.installments[0].remittance_amount_paise],
    ["awaiting_courier_payout", null, null, null, "50000", "150000", "30000"],
  );
  assert.equal(planned.case, null);

  const short = accountScope();
  const initial = await report(short, [header, paid].join("\n"));
  const batch = initial.results[0].batch!;
  await bankFile(short, "PAID", "930");
  const opened = await settlementDetail(owner, entity, { batch }, true);
  assert.deepEqual(
    [opened.check.expectedPaise, opened.check.actualPaise, opened.check.differencePaise, opened.payout?.awaitingPaise, opened.case?.status],
    ["98000", "93000", "5000", "50000", "open"],
  );
  await report(short, [header, pending].join("\n"));
  const later = await settlementDetail(owner, entity, { batch }, true);
  assert.equal(later.payout?.collectedPaise, "150000");
  assert.equal(later.payout?.awaitingPaise, "50000");
  assert.deepEqual(later.events, opened.events);
  const attempts = await Promise.all([
    report(short, csv), report(short, csv),
    bankFile(short, "PAID", "930"), bankFile(short, "ADJUSTMENT", "50"), bankFile(short, "ADJUSTMENT", "50"),
  ]);
  assert.equal(attempts.flatMap(receipt => receipt.results).filter(row => row.added).length, 1);
  const resolved = await Promise.all([1, 2, 3].map(() => settlementDetail(owner, entity, { batch }, true)));
  for (const check of resolved) {
    assert.equal(check.case?.id, opened.case?.id);
    assert.equal(check.case?.status, "resolved");
    assert.equal(check.check.actualPaise, "98000");
    assert.equal(check.check.differencePaise, "0");
    assert.equal(check.payout?.awaitingPaise, "50000");
    assert.deepEqual(check.events.map(event => event.event), ["opened", "resolved"]);
    assert.deepEqual(check.events[1].evidence.linked.map(row => row.statement_record).sort(), ["ADJUSTMENT", "PAID"]);
    assert.equal(check.events[1].evidence.courierAllocations?.[0].allocation_id, "SYN-COD-ALLOC-01");
  }
  assert.deepEqual((await settlementDetail(owner, entity, { batch }, true)).events, resolved[0].events);
  assert.deepEqual(await settlementDetail(owner, entity, { batch: completedBatch }), matched);
  await assert.rejects(settlementDetail(owner, otherEntity, { batch }), { status: 404 });

  const wrongAllocation = [
    header,
    paid.replace("SYN-COD-ALLOC-01", "ROLLBACK-ALLOC").replace("SYN-REMIT-01", "ROLLBACK-REMIT"),
    paid.replace("SYN-REMIT-01", "OTHER-REMIT"),
  ].join("\n");
  await assert.rejects(report(short, wrongAllocation), { status: 409 });
  const moved = [header, ...wrongAllocation.split("\n").slice(1, 2), paid.replace("SYN-COD-ALLOC-01", "NEW-ALLOC")].join("\n");
  await assert.rejects(report({ ...short, bank: accounts.bank }, moved), { status: 409 });
  assert.equal((await listSettlementBatches(owner, entity)).filter(row => row.provider_account === short.provider).length, 2);

  const missingPaid = accountScope();
  const missingPaidReceipt = await report(missingPaid, [header, paid.replace(",980.00,Completed", ",,Completed")].join("\n"));
  await bankFile(missingPaid, "OBSERVED", "980");
  const unknownPayout = await settlementDetail(owner, entity, { batch: missingPaidReceipt.results[0].batch! }, true);
  assert.deepEqual([unknownPayout.check.status, unknownPayout.check.expectedPaise, unknownPayout.check.actualPaise,
    unknownPayout.check.differencePaise, unknownPayout.payout?.awaitingPaise, unknownPayout.case],
  ["expected_payout_unknown", null, "98000", null, "50000", null]);
  const missingBalance = accountScope();
  const missingBalanceReceipt = await report(missingBalance, [header, paid.replace(",500.00,SYN-REMIT-01", ",,SYN-REMIT-01")].join("\n"));
  await bankFile(missingBalance, "OBSERVED", "980");
  const unknownBalance = await settlementDetail(owner, entity, { batch: missingBalanceReceipt.results[0].batch! }, true);
  assert.deepEqual([unknownBalance.check.status, unknownBalance.check.expectedPaise, unknownBalance.check.differencePaise,
    unknownBalance.payout?.awaitingPaise], ["matched", "98000", "0", null]);

  return {
    matched: matched.check.status, planned: planned.check.status,
    case: opened.case?.id, events: resolved[0].events.map(event => event.event),
    stillWithCourierPaise: resolved[0].payout?.awaitingPaise, collectedOncePaise: resolved[0].payout?.collectedPaise,
  };
}

async function exerciseCodCompletion() {
  const load = (name: string) => readFile(new URL("./research/fixtures/logistics/reports/" + name, import.meta.url), "utf8");
  const originalName = "cod-remittance.csv";
  const completionName = "cod-remittance-completed.csv";
  const [original, completion] = await Promise.all([load(originalName), load(completionName)]);
  const accountsForTest = () => ({ bank: `COD transition bank ${randomUUID()}`, provider: `COD courier ${randomUUID()}` });
  type Accounts = ReturnType<typeof accountsForTest>;

  const courier = (accounts: Accounts, csv: string, name: string) =>
    importCashFile(owner, entity, "cod_allocations", csv, name, accounts);
  const bank = (accounts: Accounts, id: string, amount: string, reference = "SYN-UTR-02") =>
    importCashFile(owner, entity, "bank", csvHeaders.bank + "\n" +
      `${accounts.bank},${accounts.provider},${id},${reference},2026-11-11,${amount}`, "cod-bank.csv");
  const check = (batch: string) => settlementDetail(owner, entity, { batch }, true);
  const reportState = (detail: Awaited<ReturnType<typeof check>>) => [
    detail.payout?.installments[0].payout_status, detail.check.expectedPaise, detail.check.actualPaise, detail.payout?.awaitingPaise,
  ];

  const accounts = accountsForTest();
  const originalReceipt = await courier(accounts, original, originalName);
  const [earlier, installment] = originalReceipt.results.map(row => row.batch!);
  await bank(accounts, "EARLIER", "930", "SYN-UTR-01");
  const earlierOpen = await check(earlier);
  await bank(accounts, "EARLIER-CORRECTION", "50", "SYN-UTR-01");
  const earlierResolved = await check(earlier);
  assert.equal(earlierResolved.case?.id, earlierOpen.case?.id);
  assert.deepEqual(earlierResolved.events.map(event => event.event), ["opened", "resolved"]);

  const pending = await check(installment);
  assert.deepEqual(reportState(pending), ["pending", null, null, "50000"]);
  assert.equal(pending.case, null);
  const receipt = await courier(accounts, completion, completionName);
  assert.equal(receipt.results[0].batch, installment);
  assert.ok(receipt.results[0].added);
  const paid = await check(installment);
  assert.deepEqual(reportState(paid), ["completed", "30000", null, "20000"]);
  assert.equal(paid.check.status, "awaiting_bank_evidence");
  assert.equal(paid.payout?.collectedPaise, "150000");
  assert.equal(paid.payout?.installments.length, 1);
  const row = paid.payout?.installments[0];
  assert.deepEqual([row?.allocation_id, row?.import_name, row?.import_line, row?.import_digest],
    ["SYN-COD-ALLOC-02", completionName, 2, receipt.digest]);
  assert.deepEqual([row?.prior_pending?.import_name, row?.prior_pending?.import_line, row?.prior_pending?.import_digest,
    row?.prior_pending?.payout_status, row?.prior_pending?.awaiting_paise],
  [originalName, 3, originalReceipt.digest, "pending", "50000"]);
  assert.equal(paid.payout?.shipments[0].awaitingSource?.import_name, completionName);

  await bank(accounts, "INSTALLMENT", "300");
  const verified = await check(installment);
  assert.deepEqual(reportState(verified), ["completed", "30000", "30000", "20000"]);
  assert.equal(verified.check.differencePaise, "0");
  assert.deepEqual(verified.check.linked.map(credit => credit.statement_record), ["INSTALLMENT"]);
  assert.deepEqual(verified.events, []);
  const reimports = await Promise.all([
    courier(accounts, completion, completionName), courier(accounts, original, originalName),
    courier(accounts, completion, completionName), bank(accounts, "INSTALLMENT", "300"),
  ]);
  assert.ok(reimports.every(file => file.results.every(line => !line.added)));
  const replayed = await Promise.all([check(installment), check(installment)]);
  assert.deepEqual(replayed, [verified, verified]);
  const unchanged = await check(earlier);
  assert.deepEqual(unchanged.check, earlierResolved.check);
  assert.deepEqual(unchanged.events, earlierResolved.events);
  assert.equal(unchanged.case?.id, earlierResolved.case?.id);
  assert.equal(unchanged.payout?.awaitingPaise, "20000");
  await assert.rejects(settlementDetail(owner, otherEntity, { batch: installment }), { status: 404 });

  const [header, completedRow] = completion.trimEnd().split(/\r?\n/);
  const rollbackRow = completedRow.replace("SYN-COD-ALLOC-02", "ROLLBACK-ALLOC")
    .replace("SYN-REMIT-02", "ROLLBACK-REMIT").replace("SYN-UTR-02", "ROLLBACK-UTR");
  const changedFile = (changed: string) => [header, rollbackRow, changed].join("\n");
  const failures = [
    { scope: accounts, csv: completedRow.replace("900000000001", "900000000002"), message: /shipment or remittance/ },
    { scope: accounts, csv: completedRow.replace("SYN-REMIT-02", "OTHER-REMIT"), message: /shipment or remittance/ },
    { scope: { ...accounts, bank: "Different route" }, csv: completedRow, message: /bank route/ },
    { scope: accounts, csv: completedRow.replace(",300.00,Completed", ",301.00,Completed"), message: /completed payout amount/ },
    { scope: accounts, csv: completedRow.replace("SYN-UTR-02", "OTHER-UTR"), message: /bank reference/ },
  ];
  for (const failure of failures) {
    await assert.rejects(courier(failure.scope, changedFile(failure.csv), "conflict.csv"),
      { status: 409, message: failure.message });
  }
  assert.deepEqual((await listSettlementBatches(owner, entity))
    .filter(batch => batch.provider_account === accounts.provider).map(batch => batch.courier_remittance).sort(),
  ["SYN-REMIT-01", "SYN-REMIT-02"]);
  assert.deepEqual(await check(installment), verified);

  const bankFirst = accountsForTest();
  const secondOriginal = await courier(bankFirst, original, originalName);
  const second = secondOriginal.results[1].batch!;
  assert.equal((await bank(bankFirst, "INSTALLMENT", "300")).results[0].batch, null);
  assert.deepEqual(reportState(await check(second)), ["pending", null, null, "50000"]);
  const omittedBalance = completion.replace(",200.00,SYN-REMIT-02", ",,SYN-REMIT-02");
  await courier(bankFirst, omittedBalance, "cod-remittance-no-balance.csv");
  const unknown = await check(second);
  assert.deepEqual(reportState(unknown), ["completed", "30000", "30000", null]);
  assert.equal(unknown.payout?.installments[0].prior_pending?.awaiting_paise, "50000");
  assert.equal(unknown.payout?.shipments[0].awaitingSource, null);
  assert.equal(unknown.check.linked.length, 1);
  assert.equal(unknown.events.length, 0);

  // The completion can be read before the older pending export, even on the same processing day.
  const completedFirst = accountsForTest();
  const sameDay = completion.replace("2026-11-11", "2026-11-10");
  const sameDayReceipt = await courier(completedFirst, sameDay, "same-day-completion.csv");
  await Promise.all([courier(completedFirst, original, originalName), courier(completedFirst, original, originalName)]);
  const sameDayCheck = await check(sameDayReceipt.results[0].batch!);
  assert.deepEqual(reportState(sameDayCheck), ["completed", "30000", null, "20000"]);
  assert.equal(sameDayCheck.payout?.installments[0].prior_pending?.import_line, 3);

  return { pending: reportState(pending), courierFirst: reportState(paid), verified: reportState(verified),
    bankFirstWithoutBalance: reportState(unknown), earlierEvents: unchanged.events.map(event => event.event) };
}

// Two overlapping courier exports and one bank credit, through the same path as scripts/cash-sample-check.ts.
async function exerciseOverlappingExports() {
  const { analyzeSample, importSample } = await import("./cash-sample-check");
  const dir = new URL("./research/fixtures/logistics/palitu-sample/", import.meta.url);
  const read = async (name: string) => ({ name, text: await readFile(new URL(name, dir), "utf8") });
  const map = JSON.parse((await read("mapping.json")).text);
  const run = async (couriers: string[], bank: string) => {
    const accounts = { bank: `Synthetic INR ${randomUUID()}`, provider: `Courier ${randomUUID()}` };
    const analysis = analyzeSample(await Promise.all(couriers.map(read)), await read(bank), map, accounts);
    return { analysis, imported: await importSample(analysis, accounts) };
  };
  const state = (r: Awaited<ReturnType<typeof run>>) =>
    r.imported.settlements.map(s => [s.remittance, s.status, s.expected, s.verified, s.balance, s.case]);
  const expected = [
    ["SYN-REM-01", "awaiting_bank_evidence", "98000", null, "20000", "none"],
    ["SYN-REM-02", "matched", "30000", "30000", "20000", "none"],
    ["SYN-REM-03", "awaiting_bank_evidence", "78500", null, "0", "none"],
    ["SYN-REM-04", "awaiting_courier_payout", null, null, "20000", "none"],
  ];
  const overlap = await run(["courier-export-1.csv", "courier-export-2.csv"], "bank-credit.csv");
  // Before the repeat fix the second export returned 409 on its first (already completed) row and rolled back.
  assert.ok(overlap.imported.steps.every(s => s.outcome === "accepted"), JSON.stringify(overlap.imported.steps));
  assert.deepEqual(overlap.imported.steps.map(s => [s.added, s.repeated]), [[3, 0], [2, 2], [1, 0], [0, 3], [0, 4], [0, 1]]);
  assert.deepEqual(state(overlap), expected);
  assert.deepEqual(overlap.analysis.payouts.map(p => [p.remittance, p.expected, p.credited, p.result]).slice(0, 2),
    [["SYN-REM-01", "98000", null, "no bank credit in sample"], ["SYN-REM-02", "30000", "30000", "matches"]]);
  // Arrival order does not change the result.
  const reversed = await run(["courier-export-2.csv", "courier-export-1.csv"], "bank-credit.csv");
  assert.deepEqual(state(reversed), expected);
  // One UTR paying two remittances stays in review rather than being attributed to either.
  const shared = await run(["courier-export-1.csv", "courier-export-2-shared-utr.csv"], "bank-credit-shared-utr.csv");
  assert.deepEqual(shared.imported.settlements.filter(s => s.status === "reference_review").map(s => [s.remittance, s.verified]),
    [["SYN-REM-02", null], ["SYN-REM-04", null]]);
  assert.equal(shared.analysis.findings[0].kind, "ambiguous_reference");
  return { overlap: state(overlap).map(r => r.slice(0, 2).join(" ")), shared: shared.imported.settlements.map(s => s.status) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  exerciseCashImports()
    .then(async legacy => ({ legacy, partial: await exercisePartialCod(), completion: await exerciseCodCompletion(),
      overlapping: await exerciseOverlappingExports() }))
    .then(console.log)
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(closeIntelligenceDB);
}
