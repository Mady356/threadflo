import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Job } from "../lib/production/workspace";
import {
  entity, jobDetail, openWorkerProfile, productionHome, productionPage, useProductionFixture, workerByName,
} from "./helpers/production-fixture";

const workshopName = "Fixture multi-skilled workshop";
const idleName = "Fixture idle workshop";

test("Production jobs, karigar lookup, independent worker drafts, accounts and responsive layouts", async ({
  page, context, baseURL,
}, info) => {
  test.setTimeout(240_000);
  await useProductionFixture(context, baseURL);
  page.setDefaultTimeout(20_000);
  page.setDefaultNavigationTimeout(60_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(productionHome);
  // The first navigation can wait on the dev server's initial compile.
  await expect(page.getByRole("tab", { name: "Jobs", exact: true })).toHaveAttribute("aria-selected", "true", { timeout: 45_000 });
  await expect(page.getByRole("heading", { name: "Active jobs", exact: true })).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search jobs" });
  await search.fill("no-matching-job-or-worker");
  await expect(page.getByText("No matching issues.", { exact: true })).toBeVisible();

  const home = await productionPage(page);
  const active = home.jobs.find(job => job.status === "active");
  expect(active, "Seeded active job").toBeDefined();
  await search.fill(active!.reference);
  const jobRow = page.getByRole("article").filter({ hasText: active!.reference });
  await expect(jobRow).toHaveCount(1);
  await jobRow.getByRole("button").filter({ hasText: active!.reference }).click();
  await expect(page.getByRole("heading", { name: active!.reference, exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("job")).toBe(active!.id);

  await page.goto(productionHome);
  await page.getByRole("button", { name: "New Job Issue", exact: true }).click();
  const issue = page.getByRole("dialog", { name: "Job Issue", exact: true });
  await issue.getByRole("button", { name: /Karigar Search name or phone/ }).click();
  const picker = page.getByRole("dialog", { name: "Select karigar" });
  const lookup = picker.getByPlaceholder("Search name or phone");
  await lookup.fill(idleName);
  await expect(picker.getByRole("button", { name: new RegExp(idleName) })).toBeVisible();
  await lookup.fill(workshopName);
  const workshopChoice = picker.getByRole("button", { name: new RegExp(workshopName) });
  await expect(workshopChoice).toContainText("Stitching");
  await expect(picker.getByRole("button", { name: new RegExp(idleName) })).toHaveCount(0);
  await workshopChoice.click();
  await expect(workshopChoice).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "Use selected karigar", exact: true }).click();
  await expect(issue.getByRole("button", { name: new RegExp("Karigar " + workshopName) })).toBeVisible();

  const workshop = await workerByName(page, workshopName);
  const stitching = await productionPage(page, { view: "workers", type: "Stitching" });
  expect(stitching.directoryWorkers?.map(worker => worker.id)).toContain(workshop.id);
  expect(stitching.directoryWorkers?.map(worker => worker.name)).not.toContain(idleName);

  const saved: Job[] = [];
  for (let index = 0; index < 2; index++) {
    await openWorkerProfile(page, workshop);
    await page.getByRole("button", { name: "Send work", exact: true }).click();
    await expect(page.getByLabel("Worker", { exact: true })).toContainText(workshopName);
    await page.getByLabel("Production step").selectOption("Stitching");
    await expect(page.locator(".pr-header")).toContainText("Saved", { timeout: 20_000 });
    const id = new URL(page.url()).searchParams.get("job")!;
    const { job } = await jobDetail(page, id);
    expect(job).toMatchObject({ id, status: "draft", process: "Stitching", worker: workshop.id });
    saved.push(job);
  }
  expect(saved[1].id).not.toBe(saved[0].id);
  await openWorkerProfile(page, workshop);
  await page.getByRole("button", { name: /Saved drafts/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Saved drafts", exact: true })).toBeVisible();
  await dialog.getByRole("button").filter({ hasText: saved[1].reference }).click();
  await expect(page.getByLabel("Production step")).toHaveValue("Stitching");
  expect(new URL(page.url()).searchParams.get("job")).toBe(saved[1].id);

  await openWorkerProfile(page, workshop);
  await page.getByRole("button", { name: "Worker details and account" }).click();
  await expect(dialog.getByRole("heading", { name: /Worker account/ })).toBeVisible();
  await expect(dialog.getByText(/^Payable /)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Completed", exact: true }).click();
  const completed = await productionPage(page, { worker: workshop.id, view: "workers", filter: "Completed" });
  const history = completed.jobs.find(job => job.status === "completed");
  expect(history, "Seeded completed job for this worker").toBeDefined();
  await expect(page.locator(".pr-worker-job").filter({ hasText: history!.reference })).toHaveCount(1);

  await page.goto(productionHome);
  for (const width of [360, 390, 430, 1440]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    await expect(page.getByRole("button", { name: "New Job Issue", exact: true })).toBeInViewport();
    await expect(page.getByRole("article").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`production-jobs-${width}.png`), animations: "disabled" });
  }
  expect(errors).toEqual([]);
});

test("Sales assignment preserves one customer piece through issue, exact scan and receipt cancellation", async ({
  page, context, baseURL,
}, info) => {
  test.setTimeout(120_000);
  await useProductionFixture(context, baseURL);
  page.setDefaultTimeout(20_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const line = "00000000-0000-4000-8000-000000000092";
  const visit = "00000000-0000-4000-8000-000000000091";
  const stockId = "00000000-0000-4000-8000-000000000095";
  const barcode = "BROWSER-EXACT-PIECE";
  const workshop = await workerByName(page, workshopName);
  // The handoff originates in Sales. Repeating the same assignment must return the existing job.
  const command = { id: randomUUID(), operationId: randomUUID(), revision: 0,
    action: "assign", payload: { line, worker: workshop.id } };
  const assign = async () => {
    const response = await page.request.post("/api/production/workspace", { data: { entity, command } });
    await expect(response).toBeOK();
    return (await response.json()).job as Job;
  };
  const job = await assign();
  expect((await assign()).id).toBe(job.id);
  expect(job).toMatchObject({ salesLineId: line, salesVisitId: visit, worker: workshop.id, process: "Alteration" });
  expect(job.inputs).toEqual([expect.objectContaining({ stockId, quantity: 1 })]);
  await page.goto(`${productionHome}&job=${job.id}`);
  if (job.status === "draft") {
    const draft = await jobDetail(page, job.id);
    expect(draft.stocks.find(stock => stock.id === stockId)).toMatchObject({
      barcode, status: "reserved", quantity: 1, metadata: { reservation: visit, salesLine: line },
    });
    await page.getByRole("button", { name: "Record issue", exact: true }).click();
    await expect(page.getByText("Goods sent. Issue recorded.", { exact: true })).toBeVisible();
  }
  const issued = await jobDetail(page, job.id);
  expect(issued.job).toMatchObject({ status: "active", paid: 0 });
  expect(issued.job.outputs).toEqual([expect.objectContaining({ quantity: 1, returned: 0 })]);
  await page.getByRole("button", { name: "Receive items", exact: true }).click();
  const receipt = page.getByRole("dialog", { name: "Receive items", exact: true });
  const returned = receipt.getByRole("checkbox", { name: `Returned ${barcode}`, exact: true });
  await expect(returned).not.toBeChecked();
  await expect(receipt.getByRole("button", { name: /Record receipt/ })).toBeDisabled();
  await returned.check();
  const held = receipt.getByRole("checkbox", { name: `Hold ${barcode}`, exact: true });
  await held.check();
  await receipt.getByRole("button", { name: "Scan returned piece", exact: true }).click();
  const manualCode = page.getByPlaceholder("Type product, barcode, or supplier item code");
  await manualCode.fill(barcode);
  await manualCode.press("Enter");
  await expect(manualCode).toHaveCount(0);
  await expect(returned).toBeChecked();
  await expect(held).toBeChecked();
  await expect(receipt.getByRole("button", { name: /Record receipt/ })).toContainText("1 pcs");
  await page.screenshot({ path: info.outputPath("production-exact-piece-receipt.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(receipt).toHaveCount(0);
  const after = await jobDetail(page, job.id);
  expect(after.job).toEqual(issued.job);
  expect(after.receipts).toEqual(issued.receipts);
  expect(after.stocks.slice().sort((a, b) => a.id.localeCompare(b.id))).toEqual(
    issued.stocks.slice().sort((a, b) => a.id.localeCompare(b.id)),
  );
});
