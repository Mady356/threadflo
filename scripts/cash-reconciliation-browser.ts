import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { importCashFile, recentBankEvidence } from "../lib/server/cash-imports";
import { listSettlementBatches, settlementDetail } from "../lib/server/cash-reconciliation";
import { csvHeaders, type ImportKind, type ReportScope } from "../lib/intelligence/cash-reconciliation/import-format";
import { formatPaise } from "../lib/intelligence/cash-reconciliation/settlement";
import { entity, foreign, otherEntity, owner, salesperson } from "./order-operations-fixture";
import { ambiguousBatch, batchReference, importCredit, importProviderEvidence, laterBatch, otherBatch, primaryBatch } from "./cash-reconciliation-fixture";

const check = expect.configure({ timeout: 45_000 });
const origin = "http://localhost:3197";
const endpoint = `${origin}/api/intelligence/cash-reconciliation`;
const token = process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "intelligence-local-test-only";

async function main() {
  const db = intelligenceLocalDB();
  assert.ok(db, "Seed a fresh isolated Cash fixture before running browser acceptance.");
  const output = process.env.THREADFLO_CASH_BROWSER_OUTPUT ?? join(tmpdir(), "threadflo-cash-browser-evidence");
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome" });
  const stages: { step: string; expected: string; verified: string; difference: string; state: string }[] = [];
  function record(step: string, data: Awaited<ReturnType<typeof settlementDetail>>) {
    const display = (paise: string | null) => paise === null ? "Unknown" : formatPaise(paise);
    stages.push({ step, expected: display(data.check.expectedPaise), verified: display(data.check.actualPaise),
      difference: display(data.check.differencePaise), state: data.case?.status ?? data.check.status });
  }
  try {
    assert.equal((await fetch(`${endpoint}?entity=${entity}`)).status, 401);
    await assert.rejects(listSettlementBatches(salesperson, entity), { status: 403 });
    await assert.rejects(listSettlementBatches(foreign, entity), { status: 403 });
    for (const restricted of [foreign, salesperson]) {
      await assert.rejects(importCashFile(restricted, entity, "bank", csvHeaders.bank), { status: 403 });
      await assert.rejects(importCashFile(restricted, entity, "cod_allocations", csvHeaders.cod_allocations), { status: 403 });
      await assert.rejects(recentBankEvidence(restricted, entity), { status: 403 });
    }
    assert.equal(formatPaise("900719925474099301"), "₹9,00,71,99,25,47,40,993.01");

    const page = await browser.newPage({ viewport: { width: 1280, height: 900 },
      extraHTTPHeaders: { "x-intelligence-test-token": token } });
    const errors: string[] = [];
    const failedRequests: string[] = [];
    const externalRequests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    // The app shell loads item naming from Supabase, which this test harness deliberately disables.
    const namingEndpoint = origin + "/api/item-naming";
    page.on("console", message => {
      const namingFixtureError = message.location().url === namingEndpoint && message.text().includes("503");
      if (message.type() === "error" && !namingFixtureError) errors.push(message.text());
    });
    page.on("response", response => {
      const namingFixtureError = response.url() === namingEndpoint && response.status() === 503;
      if (response.status() >= 400 && !namingFixtureError) failedRequests.push(`${response.status()} ${response.url()}`);
    });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      externalRequests.push(url.hostname);
      return route.abort();
    });

    await page.goto(origin + "/login?next=%2Fintelligence");
    // The password visibility control demonstrates that the login form has hydrated.
    const showPassword = page.getByRole("button", { name: "Show password", exact: true });
    const hidePassword = page.getByRole("button", { name: "Hide password", exact: true });
    await check(showPassword).toBeVisible();
    await check(async () => {
      if (await showPassword.isVisible()) await showPassword.click();
      await expect(hidePassword).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 30_000 });
    await page.getByLabel("Email", { exact: true }).fill("cash-staff@example.invalid");
    await page.getByLabel("Password", { exact: true }).fill("synthetic-local-password");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForFunction(() => Boolean(localStorage.getItem("satvaseekr-dev-auth-user")));
    await page.goto(origin + "/intelligence");
    const cashTab = page.getByRole("button", { name: "Cash", exact: true });
    await check(cashTab).toBeVisible();
    await cashTab.click();
    await check(cashTab).toHaveAttribute("aria-current", "page");
    await check(page.getByRole("heading", { name: "Cash & Reconciliation" })).toBeVisible();
    await check(page).toHaveTitle(/Threadflo/i);
    const stores = page.getByRole("combobox", { name: "Intelligence store" });
    await stores.selectOption(entity);
    await page.getByRole("link", { name: new RegExp(batchReference) }).click();
    const settlement = page.getByRole("region", { name: batchReference, exact: true });
    const bank = page.getByRole("region", { name: "Bank evidence" });
    const caseRegion = page.getByRole("region", { name: "Discrepancy case" });
    const recheck = page.getByRole("button", { name: "Check settlement evidence" });
    const values = (label: string, value: string) => check(settlement.locator("dl > div").filter({ hasText: label }).locator("dd")).toHaveText(value);

    async function monitor() {
      const response = page.waitForResponse(r => r.url().startsWith(endpoint) && r.request().method() === "POST");
      await recheck.click();
      const result = await response;
      assert.equal(result.status(), 200, await result.text());
      await check(recheck).toBeEnabled();
      return result.json() as Promise<Awaited<ReturnType<typeof settlementDetail>>>;
    }

    await check(settlement).toContainText("₹10,000.00 − ₹250.00 − ₹1,000.00 = ₹8,750.00");
    const missing = await monitor();
    await check(settlement).toContainText("Awaiting bank evidence");
    await values("Verified bank credits", "Unknown");
    await values("Remaining difference", "Unknown");
    assert.equal(missing.case, null);
    record("Bank evidence missing", missing);

    await importCredit(db, "initial");
    const beforeCheck = await settlementDetail(owner, entity, { batch: primaryBatch });
    assert.equal(beforeCheck.check.differencePaise, "10000");
    assert.equal(beforeCheck.case, null);
    const initial = await monitor();
    assert.ok(initial.case);
    assert.equal(initial.events.length, 1);
    await values("Verified bank credits", "₹8,650.00");
    await values("Remaining difference", "₹100.00");
    await check(caseRegion).toContainText("Cause unknown");
    await bank.getByText("BANK-001 · ₹8,650.00", { exact: true }).click();
    await check(bank).toContainText("The exact settlement reference identifies one batch");
    await page.screenshot({ path: join(output, "cash-01-open-case.png"), fullPage: true });
    record("Exact bank credit", initial);

    await settlement.getByText("Refund included in batch · ₹1,000.00", { exact: true }).click();
    const refundLink = settlement.getByRole("link", { name: "Open existing Order Operations refund case" });
    const refundCaseId = initial.allocations.find(line => line.kind === "refund")?.refundCaseId;
    assert.ok(refundCaseId);
    await check(refundLink).toHaveAttribute("href", `/intelligence?view=orders&case=${refundCaseId}`);
    await refundLink.click();
    await check(page.getByRole("region", { name: "Selected case" })).toContainText("Refund coordination is still open");
    await page.goBack();
    await check(settlement).toBeVisible();

    await importCredit(db, "unrelated");
    const unrelated = await monitor();
    assert.equal(unrelated.case?.id, initial.case.id);
    assert.equal(unrelated.events.length, 1);
    await bank.getByText("BANK-002 · ₹100.00", { exact: true }).click();
    await check(bank).toContainText("This bank record carries a different settlement reference");
    await values("Remaining difference", "₹100.00");
    await check(caseRegion).toContainText("Cause unknown");
    record("Unrelated ₹100 credit", unrelated);

    await importCredit(db, "correction");
    const correction = await monitor();
    assert.equal(correction.case?.id, initial.case.id);
    assert.deepEqual(correction.events.map(event => event.event), ["opened", "resolved"]);
    assert.deepEqual(correction.events[1].evidence.linked.map(credit => credit.statement_record), ["BANK-001", "BANK-003"]);
    await values("Verified bank credits", "₹8,750.00");
    await values("Remaining difference", "₹0.00");
    await check(caseRegion).toContainText("Verified resolution");
    await bank.getByText("BANK-003 · ₹100.00", { exact: true }).click();
    await check(bank).toContainText("Bank correction explicitly linked to this settlement batch");
    record("Explicit ₹100 correction", correction);

    await Promise.all([importCredit(db, "initial"), importCredit(db, "correction"), importCredit(db, "correction")]);
    const scope = new URLSearchParams({ entity, batch: primaryBatch });
    const repeats = await Promise.all(Array.from({ length: 3 }, () => page.request.post(`${endpoint}?${scope}`)));
    for (const repeat of repeats) {
      assert.equal(repeat.status(), 200, await repeat.text());
      const replay = await repeat.json() as Awaited<ReturnType<typeof settlementDetail>>;
      assert.deepEqual(replay.case, correction.case);
      assert.deepEqual(replay.events, correction.events);
      assert.deepEqual(replay.check, correction.check);
    }
    record("Re-import and concurrent monitor replay", correction);

    await caseRegion.getByRole("link", { name: "Open case record" }).click();
    await check(page).toHaveURL(new RegExp(`case=${initial.case.id}`));
    await check(caseRegion).toContainText("Resolved from verified bank credits");
    await check(caseRegion.getByText("Resolved from verified bank credits", { exact: true })).toHaveCount(1);
    const resolution = caseRegion.getByRole("listitem").filter({ hasText: "Resolved from verified bank credits" }).first();
    await resolution.getByText("Supporting bank records", { exact: true }).click();
    await check(resolution.getByText("BANK-001 · ₹8,650.00", { exact: true })).toBeVisible();
    await resolution.getByText("BANK-003 · ₹100.00", { exact: true }).click();
    await check(resolution).toContainText("Explicit correction for this batch.");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: join(output, "cash-02-verified-case-mobile.png"), fullPage: true });

    await importProviderEvidence(db, "collision");
    await page.reload();
    await check(caseRegion.getByText("Prior resolution needs review", { exact: true })).toBeVisible();
    await check(caseRegion.getByText("Verified resolution", { exact: true })).toHaveCount(0);
    const reopened = await monitor();
    assert.equal(reopened.case?.id, initial.case.id);
    assert.equal(reopened.case?.status, "open");
    assert.deepEqual(reopened.events.map(row => row.event), ["opened", "resolved", "reopened"]);
    assert.equal(reopened.check.actualPaise, "10000");
    assert.equal(reopened.check.differencePaise, null);
    assert.deepEqual(reopened.events[2].evidence.excluded?.map(row => [row.credit.statement_record, row.reason]),
      [["BANK-001", "ambiguous"]]);
    assert.deepEqual((await monitor()).events, reopened.events);
    record("Later batch reuses the bank reference", reopened);

    await Promise.all([importProviderEvidence(db, "confirmation"), importProviderEvidence(db, "confirmation")]);
    const confirmed = await monitor();
    assert.equal(confirmed.case?.id, initial.case.id);
    assert.equal(confirmed.case?.status, "resolved");
    assert.deepEqual(confirmed.events.map(row => row.event), ["opened", "resolved", "reopened", "resolved"]);
    assert.equal(confirmed.check.actualPaise, "875000");
    assert.equal(confirmed.check.differencePaise, "0");
    assert.equal(confirmed.events[3].evidence.linked.find(row => row.statement_record === "BANK-001")?.link_reference,
      "PROVIDER-CONFIRM-104A");
    await check(caseRegion.getByText("Verified resolution", { exact: true })).toBeVisible();
    assert.deepEqual((await monitor()).events, confirmed.events);
    const later = await settlementDetail(owner, entity, { batch: laterBatch }, true);
    assert.equal(later.check.status, "awaiting_bank_evidence");
    assert.equal(later.check.actualPaise, null);
    record("Provider identifies the owner of BANK-001", confirmed);

    await page.goto(`${origin}/intelligence?view=cash&batch=${ambiguousBatch}`);
    const ambiguous = await monitor();
    await check(page.getByRole("region", { name: "Bank evidence" })).toContainText("BANK-004 · ₹8,750.00");
    await check(page.getByText("Bank reference needs review", { exact: true })).toBeVisible();
    assert.equal(ambiguous.check.actualPaise, null);
    assert.equal(ambiguous.case, null);
    record("Ambiguous reference", ambiguous);

    await page.getByRole("link", { name: "All settlement batches" }).click();
    await stores.selectOption(otherEntity);
    await page.getByRole("link", { name: new RegExp(batchReference) }).click();
    await check(page).toHaveURL(new RegExp(`batch=${otherBatch}`));
    await values("Verified bank credits", "₹8,750.00");
    await check(caseRegion).toContainText("No discrepancy case recorded.");
    const secondStore = await settlementDetail(owner, otherEntity, { batch: otherBatch });
    record("Second store with the same amounts", secondStore);
    assert.equal((await page.request.get(`${endpoint}?entity=${otherEntity}&case=${initial.case.id}`)).status(), 404);
    const forbidden = await page.request.post(`${endpoint}?${scope}`, { headers: { origin: "https://example.invalid" } });
    assert.equal(forbidden.status(), 403);
    await page.getByRole("link", { name: "All settlement batches" }).click();
    await stores.selectOption(entity);
    const intake = page.getByRole("region", { name: "Import settlement evidence" });
    const receipt = intake.getByRole("region", { name: "Import receipt" });
    async function uploadFile(kind: ImportKind, name: string, csv: string, accounts?: ReportScope) {
      await intake.getByLabel("Source", { exact: true }).selectOption(kind);
      if (accounts) {
        await intake.getByLabel("Bank account", { exact: true }).fill(accounts.bank);
        await intake.getByLabel("Courier account", { exact: true }).fill(accounts.provider);
      }
      await intake.getByLabel("CSV file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(csv) });
      await intake.getByRole("button", { name: "Import evidence" }).click();
      await check(receipt).toBeVisible();
    }
    const upload = (kind: "bank" | "cod", row: string) => uploadFile(kind, kind + ".csv", csvHeaders[kind] + "\n" + row);
    await upload("bank","Browser INR,Browser courier,DEP,REF-COD,2026-12-10,900.00");
    await check(receipt).toContainText("No matching settlement");
    await upload("cod","Browser INR,Browser courier,REM,REF-COD,2026-12-10,ORDER-104,1000.00,50.00");
    await check(receipt).toContainText("1 new");
    await upload("cod","Browser INR,Browser courier,REM,REF-COD,2026-12-10,ORDER-104,1000.00,50.00");
    await check(receipt).toContainText("1 already recorded");
    await receipt.getByRole("link", { name: "View settlement" }).click();
    await check(page.getByRole("heading", { name: "Courier remittance REM" })).toBeVisible();
    await check(page.getByText(/ORDER-104 · collected/)).toContainText("deducted ₹50.00");
    const codOpen = await monitor();
    assert.equal(codOpen.check.expectedPaise, "95000");
    assert.equal(codOpen.check.actualPaise, "90000");
    assert.equal(codOpen.check.differencePaise, "5000");
    assert.equal(codOpen.case?.status, "open");
    await check(caseRegion).toContainText("₹50.00 shortfall");
    record("COD deposit arrives short", codOpen);
    await page.getByRole("link", { name: "All settlement batches" }).click();
    await upload("bank","Browser INR,Browser courier,DEP-CORRECTION,REF-COD,2026-12-10,50.00");
    await check(receipt).toContainText("Linked bank credit");
    await receipt.getByRole("link", { name: "View settlement" }).click();
    const codResolved = await monitor();
    assert.equal(codResolved.case?.id, codOpen.case?.id);
    assert.equal(codResolved.check.actualPaise, "95000");
    assert.equal(codResolved.check.differencePaise, "0");
    assert.deepEqual(codResolved.events.map(event => event.event), ["opened", "resolved"]);
    assert.deepEqual(codResolved.events[1].evidence.linked.map(credit => credit.statement_record),
      ["DEP", "DEP-CORRECTION"]);
    await check(caseRegion).toContainText("Verified resolution");
    record("COD correction arrives", codResolved);
    await page.screenshot({ path: join(output, "cash-03-cod-resolution-mobile.png"), fullPage: true });
    const reportName = "cod-remittance.csv";
    const reportCsv = await readFile(new URL("./research/fixtures/logistics/reports/" + reportName, import.meta.url), "utf8");
    const allBatches = page.getByRole("link", { name: "All settlement batches" });
    const remittance = page.getByRole("region", { name: "Courier remittance evidence" });
    const totals = page.locator('dl[aria-label="Payout totals"]');
    const total = (label: string, value: string) => check(totals.getByText(label, { exact: true }).locator("..").locator("dd")).toHaveText(value);
    const receiptRow = (allocation: string) => receipt.getByRole("listitem").filter({ hasText: allocation });
    const openCompleted = () => receiptRow("SYN-COD-ALLOC-01").getByRole("link", { name: "View settlement" }).click();
    const bankRow = (accounts: ReportScope, record: string, value: string, reference = "SYN-UTR-01") =>
      `${accounts.bank},${accounts.provider},${record},${reference},2026-11-11,${value}`;

    await allBatches.click();
    const matchedAccounts = { bank: "Partial match bank", provider: "Partial match courier" };
    await upload("bank", bankRow(matchedAccounts, "PARTIAL-MATCH", "980.00"));
    await uploadFile("cod_allocations", reportName, reportCsv, matchedAccounts);
    await check(receipt).toContainText("2 new");
    await openCompleted();
    await total("Expected in this bank payout", "₹980.00");
    await total("Verified bank credits", "₹980.00");
    await total("Bank difference", "₹0.00");
    await total("Still with courier", "₹500.00");
    await check(page.getByText("Payout matched", { exact: true })).toBeVisible();
    await check(remittance).toContainText("Original collections for these shipments · ₹1,500.00");
    const completedAllocation = remittance.getByText("Installment SYN-COD-ALLOC-01 · Completed payout", { exact: true });
    await completedAllocation.click();
    await check(completedAllocation.locator("..").getByText("cod-remittance.csv · row 2", { exact: true })).toBeVisible();
    await check(remittance).toContainText("Deduction reported₹20.00");
    record("Partial COD matched with balance at courier", await monitor());

    const plannedAllocation = remittance.getByText("Installment SYN-COD-ALLOC-02 · Planned payout", { exact: true });
    await plannedAllocation.click();
    await remittance.getByRole("link", { name: "Open remittance SYN-REMIT-02" }).click();
    await check(remittance.getByRole("heading", { name: "Courier remittance SYN-REMIT-02" })).toBeVisible();
    await total("Expected in this bank payout", "Unknown");
    await total("Verified bank credits", "Unknown");
    await total("Bank difference", "Unknown");
    await total("Still with courier", "₹500.00");
    await check(page.getByText("Awaiting courier payout", { exact: true })).toBeVisible();
    await plannedAllocation.click();
    await check(plannedAllocation.locator("..").getByText("cod-remittance.csv · row 3", { exact: true })).toBeVisible();
    await check(remittance).toContainText("Planned payout amount₹300.00");
    await check(remittance).toContainText("Original collections for these shipments · ₹1,500.00");
    record("Separate planned COD installment", await monitor());

    await allBatches.click();
    const shortAccounts = { bank: "Partial short bank", provider: "Partial short courier" };
    await uploadFile("cod_allocations", reportName, reportCsv, shortAccounts);
    await openCompleted();
    await total("Verified bank credits", "Unknown");
    await allBatches.click();
    await upload("bank", bankRow(shortAccounts, "PARTIAL-DEPOSIT", "930.00"));
    await receipt.getByRole("link", { name: "View settlement" }).click();
    const partialOpen = await monitor();
    assert.ok(partialOpen.case);
    assert.deepEqual(partialOpen.events.map(event => event.event), ["opened"]);
    await total("Expected in this bank payout", "₹980.00");
    await total("Verified bank credits", "₹930.00");
    await total("Bank difference", "₹50.00");
    await total("Still with courier", "₹500.00");
    await check(caseRegion).toContainText("₹50.00 shortfall");
    record("Partial COD bank shortfall", partialOpen);

    await allBatches.click();
    await uploadFile("cod_allocations", reportName, reportCsv, shortAccounts);
    await check(receipt).toContainText("2 already recorded");
    const correctionCsv = bankRow(shortAccounts, "PARTIAL-CORRECTION", "50.00");
    await upload("bank", correctionCsv);
    await receipt.getByRole("link", { name: "View settlement" }).click();
    const partialResolved = await monitor();
    assert.equal(partialResolved.case?.id, partialOpen.case.id);
    assert.deepEqual(partialResolved.events.map(event => event.event), ["opened", "resolved"]);
    await total("Verified bank credits", "₹980.00");
    await total("Bank difference", "₹0.00");
    await total("Still with courier", "₹500.00");
    await check(caseRegion).toContainText("Verified resolution");
    const partialResolution = caseRegion.getByRole("listitem").filter({ hasText: "Resolved from verified bank credits" });
    await partialResolution.getByText("Supporting bank records", { exact: true }).click();
    await check(partialResolution.getByText("PARTIAL-DEPOSIT · ₹930.00", { exact: true })).toBeVisible();
    await check(partialResolution.getByText("PARTIAL-CORRECTION · ₹50.00", { exact: true })).toBeVisible();

    const replay = await Promise.all([
      page.request.post(`${endpoint}?entity=${entity}&import=cod_allocations`, {
        data: reportCsv,
        headers: { "Content-Type": "text/csv", "X-Cash-Bank-Account": shortAccounts.bank, "X-Cash-Courier-Account": shortAccounts.provider },
      }),
      page.request.post(`${endpoint}?entity=${entity}&import=bank`, {
        data: csvHeaders.bank + "\n" + correctionCsv, headers: { "Content-Type": "text/csv" },
      }),
    ]);
    for (const response of replay) {
      assert.equal(response.status(), 200, await response.text());
      assert.ok((await response.json() as Awaited<ReturnType<typeof importCashFile>>).results.every(row => !row.added));
    }
    assert.deepEqual((await monitor()).events, partialResolved.events);
    record("Partial COD after verified bank correction and replay", partialResolved);
    await page.screenshot({ path: join(output, "cash-04-partial-cod-resolution-mobile.png"), fullPage: true });

    const completionName = "cod-remittance-completed.csv";
    const completionCsv = await readFile(new URL("./research/fixtures/logistics/reports/" + completionName, import.meta.url), "utf8");
    const openInstallment = () => receiptRow("SYN-COD-ALLOC-02").getByRole("link", { name: "View settlement" }).click();
    const completedInstallment = remittance.getByText("Installment SYN-COD-ALLOC-02 · Completed payout", { exact: true });
    const transitions: Array<{ stage: string; courier: string | null; expectedPaise: string | null;
      bankPaise: string | null; balancePaise: string | null }> = [];
    function recordTransition(stage: string, result: Awaited<ReturnType<typeof settlementDetail>>) {
      transitions.push({ stage, courier: result.payout?.installments[0]?.payout_status ?? null,
        expectedPaise: result.check.expectedPaise, bankPaise: result.check.actualPaise,
        balancePaise: result.payout?.awaitingPaise ?? null });
    }

    await allBatches.click();
    const courierFirst = { bank: "Transition bank", provider: "Transition courier" };
    await uploadFile("cod_allocations", reportName, reportCsv, courierFirst);
    await openInstallment();
    await total("Expected in this bank payout", "Unknown");
    await total("Verified bank credits", "Unknown");
    await total("Still with courier", "₹500.00");
    await check(page.getByText("Awaiting courier payout", { exact: true })).toBeVisible();
    recordTransition("Original installment", await monitor());

    await allBatches.click();
    await uploadFile("cod_allocations", completionName, completionCsv, courierFirst);
    await openInstallment();
    await total("Expected in this bank payout", "₹300.00");
    await total("Verified bank credits", "Unknown");
    await total("Still with courier", "₹200.00");
    await check(page.getByText("Awaiting bank evidence", { exact: true })).toBeVisible();
    await check(remittance).toContainText("Courier balance source · cod-remittance-completed.csv · row 2");
    await check(remittance).toContainText("Original collections for these shipments · ₹1,500.00");
    await completedInstallment.click();
    await check(completedInstallment.locator("..")).toContainText("Courier-reported paid₹300.00");
    const earlierReport = completedInstallment.locator("..").getByText("Earlier courier report · Planned payout", { exact: true });
    await earlierReport.click();
    await check(earlierReport.locator("..").getByText("cod-remittance.csv · row 3", { exact: true })).toBeVisible();
    await check(earlierReport.locator("..")).toContainText("Awaiting remittance reported₹500.00");
    const courierPaid = await monitor();
    assert.equal(courierPaid.payout?.installments.length, 1);
    assert.equal(courierPaid.check.linked.length, 0);
    assert.deepEqual(courierPaid.events, []);
    recordTransition("Courier completion arrives first", courierPaid);

    await allBatches.click();
    const paidBankRow = bankRow(courierFirst, "INSTALLMENT-300", "300.00", "SYN-UTR-02");
    await upload("bank", paidBankRow);
    await receipt.getByRole("link", { name: "View settlement" }).click();
    await total("Verified bank credits", "₹300.00");
    await total("Bank difference", "₹0.00");
    await total("Still with courier", "₹200.00");
    await check(page.getByText("Payout matched", { exact: true })).toBeVisible();
    const courierVerified = await monitor();
    assert.deepEqual(courierVerified.check.linked.map(credit => credit.statement_record), ["INSTALLMENT-300"]);
    assert.deepEqual(courierVerified.events, []);
    recordTransition("Corresponding bank credit verified", courierVerified);

    const reportHeaders = { "Content-Type": "text/csv", "X-Cash-Bank-Account": courierFirst.bank,
      "X-Cash-Courier-Account": courierFirst.provider };
    const transitionReplays = await Promise.all([
      page.request.post(`${endpoint}?entity=${entity}&import=cod_allocations`, { data: completionCsv, headers: reportHeaders }),
      page.request.post(`${endpoint}?entity=${entity}&import=cod_allocations`, { data: reportCsv, headers: reportHeaders }),
      page.request.post(`${endpoint}?entity=${entity}&import=bank`, {
        data: csvHeaders.bank + "\n" + paidBankRow, headers: { "Content-Type": "text/csv" },
      }),
    ]);
    for (const response of transitionReplays) {
      assert.equal(response.status(), 200, await response.text());
      assert.ok((await response.json() as Awaited<ReturnType<typeof importCashFile>>).results.every(row => !row.added));
    }
    assert.deepEqual(await monitor(), courierVerified);

    await allBatches.click();
    const bankFirst = { bank: "Bank first INR", provider: "Bank first courier" };
    await uploadFile("cod_allocations", reportName, reportCsv, bankFirst);
    const pendingLink = await receiptRow("SYN-COD-ALLOC-02").getByRole("link", { name: "View settlement" }).getAttribute("href");
    assert.ok(pendingLink);
    await upload("bank", bankRow(bankFirst, "BANK-FIRST-300", "300.00", "SYN-UTR-02"));
    await check(receipt).toContainText("No matching settlement");
    await page.goto(origin + pendingLink);
    await check(page.getByText("Awaiting courier payout", { exact: true })).toBeVisible();
    await total("Verified bank credits", "Unknown");
    recordTransition("Bank credit posted first", await monitor());
    await allBatches.click();
    const noBalance = completionCsv.replace(",200.00,SYN-REMIT-02", ",,SYN-REMIT-02");
    await uploadFile("cod_allocations", "completion-without-balance.csv", noBalance, bankFirst);
    await openInstallment();
    await total("Expected in this bank payout", "₹300.00");
    await total("Verified bank credits", "₹300.00");
    await total("Bank difference", "₹0.00");
    await total("Still with courier", "Unknown");
    await check(page.getByText("Payout matched", { exact: true })).toBeVisible();
    const bankVerified = await monitor();
    assert.deepEqual(bankVerified.check.linked.map(credit => credit.statement_record), ["BANK-FIRST-300"]);
    assert.equal(bankVerified.payout?.installments[0]?.prior_pending?.awaiting_paise, "50000");
    assert.deepEqual(bankVerified.events, []);
    recordTransition("Later courier completion omits the balance", bankVerified);
    await page.screenshot({ path: join(output, "cash-05-completed-cod-installment-mobile.png"), fullPage: true });

    assert.deepEqual(errors, []);
    assert.deepEqual(failedRequests, []);
    assert.deepEqual(externalRequests, []);
    console.table(stages);
    console.table(transitions);
    console.log(`PASS signed-in Cash workflow and evidence-only resolution. Case ${initial.case.id}.`);
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeIntelligenceDB);
