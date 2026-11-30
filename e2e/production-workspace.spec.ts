import { test, expect } from "@playwright/test";
import { entity, jobDetail, openWorkerProfile, productionHome, productionPage, useProductionFixture, workerByName } from "./helpers/production-fixture";
test("isolated database: mobile overview, contextual worker creation, autosave, receipt and reconciliation", async ({
  page,
  context,
  baseURL,
}, info) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(45000);
  await useProductionFixture(context, baseURL);
  const errors: string[] = [];
  const productionRequests: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/production/"))
      productionRequests.push(`${request.method()} ${url.pathname}`);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  let releaseLoading!: () => void;
  const loadingGate = new Promise<void>((resolve) => {
    releaseLoading = resolve;
  });
  await page.route("**/api/production/home?*", async (route) => {
    await loadingGate;
    await route.continue();
  });
  await page.goto(productionHome);
  await expect(
    page.getByRole("status").filter({hasText:/Loading/}),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("production-loading-390.png"),
    animations: "disabled",
  });
  releaseLoading();
  const overview = page.getByRole("heading", { name: "Active jobs", exact: true });
  await expect(overview).toBeVisible();
  await page.unroute("**/api/production/home?*");
  await page.screenshot({ path: info.outputPath("production-overview-390.png") });
  const search = page.getByRole("textbox", { name: "Search jobs" });
  await search.fill("no-such-fictional-job");
  await expect(page.getByText("No matching issues.", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("production-no-match-390.png") });
  await search.clear();
  await page.getByRole("button", { name: "New Job Issue", exact: true }).click();
  const issue = page.getByRole("dialog", { name: "Job Issue", exact: true });
  await issue.getByRole("button", { name: /Karigar Search name or phone/ }).click();
  const picker = page.getByRole("dialog", { name: "Select karigar" });
  await picker.getByRole("button", { name: /Add karigar/ }).click();
  const name = `UI Worker ${Date.now()}`;
  await picker.getByLabel("Name", { exact: true }).fill(name);
  await picker.getByLabel("Phone", { exact: true }).fill("9000000123");
  await picker.getByLabel("Embroidery", { exact: true }).check();
  await picker.getByLabel("Stitching", { exact: true }).check();
  await picker.getByRole("button", { name: "Add worker", exact: true }).click();
  await expect(picker.getByLabel("Name", { exact: true })).toHaveCount(0);

  const worker = await workerByName(page, name);
  expect(worker.metadata?.workTypes).toEqual(expect.arrayContaining(["Embroidery", "Stitching"]));
  await openWorkerProfile(page, worker);
  await page.getByRole("button", { name: "Send work", exact: true }).click();
  await expect(page.getByLabel("Worker", { exact: true })).toContainText(name);
  await page.getByLabel("Production step").selectOption("Stitching");
  await expect(page.locator(".pr-header")).toContainText("Saved");
  const draftId = new URL(page.url()).searchParams.get("job")!;
  const draft = await jobDetail(page, draftId);
  expect(draft.job).toMatchObject({ id: draftId, worker: worker.id, process: "Stitching", status: "draft" });
  await page.screenshot({ path: info.outputPath("production-draft-390.png") });
  await page.reload();
  await expect(page.getByLabel("Production step")).toHaveValue("Stitching");

  const data = await productionPage(page);
  const emptyEntity = data.entities.find(branch => branch.name === "Empty Production fixture");
  expect(emptyEntity).toBeDefined();
  await page.goto(`/production?entity=${emptyEntity!.id}`);
  await expect(page.getByText("No work with karigars yet.", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("production-empty-390.png") });
  const dialog = page.getByRole("dialog");
  const partial = data.jobs.find(
    (j: any) =>
      j.mode === "same" &&
      j.outputs.reduce((sum: number, o: any) => sum + o.returned, 0) === 17 &&
      j.status === "active",
  );
  expect(partial, "17-piece partial return fixture").toBeDefined();
  if (partial) {
    await page.goto(`/production?entity=${entity}&job=${partial.id}`);
    await expect(
      page.getByRole("button", { name: "Receive items", exact: true }),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath("production-partial-390.png") });
  }
  const active = data.jobs.find(
    (j: any) =>
      j.status === "active" &&
      j.mode === "same" &&
      j.inputs.some((i:any)=>i.name==="KUR-001 M") && j.outputs.some((o: any) => o.returned < o.quantity),
  );
  expect(active).toBeTruthy();
  const beforeReceipt = await jobDetail(page, active!.id);
  await page.goto(`/production?entity=${entity}&job=${active!.id}`);
  await expect(
    page.getByRole("button", { name: "Receive items", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("production-issued-390.png") });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Receive items", exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", { name: "Receive items" }),
  ).toBeVisible();
  const qty = dialog.getByRole("spinbutton").first();
  await expect(qty).toHaveValue("");
  await dialog.getByRole("button", { name: /Receive all remaining/ }).click();
  await page.screenshot({
    path: info.outputPath("production-ordinary-receipt-390.png"),
  });
  await dialog
    .getByRole("button", { name: "Hold some", exact: true })
    .first()
    .click();
  await dialog.getByRole("button", { name: "Hold all", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: /Accept all.*clears/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: /Accept all/ }).click();
  await expect(dialog.getByLabel("Hold KUR-001 M")).toHaveValue("0");
  await page.screenshot({ path: info.outputPath("production-receipt-390.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page
    .getByRole("button", { name: "Receive items", exact: true })
    .click();
  await expect(dialog.getByRole("spinbutton").first()).toHaveValue("");
  await dialog.getByRole("button", { name: /Receive all remaining/ }).click();
  productionRequests.length = 0;
  await dialog.getByRole("button", { name: /Record receipt/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByText("Receipt recorded.", { exact: true }),
  ).toBeVisible();
  expect(productionRequests.filter((request) => request === "POST /api/production/workspace")).toHaveLength(1);
  const afterReceipt = await jobDetail(page, active!.id);
  expect(afterReceipt.receipts).toHaveLength(beforeReceipt.receipts.length + 1);
  expect(afterReceipt.job.outputs.every(output => output.returned === output.quantity)).toBe(true);
  expect(afterReceipt.job.paid).toBe(beforeReceipt.job.paid);
  // Older isolated fixture RPCs omit stockChanges and use one authoritative refresh.
  expect(productionRequests.filter((request) => request.startsWith("GET /api/production/")).length).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: info.outputPath("production-completed-390.png"),
    animations: "disabled",
  });
  const different = data.jobs.find(
    (j: any) => j.mode === "different" && j.status === "active",
  );
  expect(different, "material reconciliation fixture").toBeDefined();
  await page.goto(`/production?entity=${entity}&job=${different!.id}`);
  await expect(
    page.getByRole("button", { name: "Reconcile materials", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("production-transformation-390.png"),
  });
  await page
    .getByRole("button", { name: "Reconcile materials", exact: true })
    .click();
  await expect(
    dialog.getByText(
      "Cumulative totals to date. Only new differences are recorded.",
    ),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("production-materials-390.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  let heldJob: any;
  for (const candidate of data.jobs.filter((j:any)=>j.mode === "same" && j.status === "active" && j.outputs.every((o:any)=>o.returned === o.quantity))) {
    const detail=await (await page.request.get(`/api/production/jobs/${candidate.id}?entity=${entity}`)).json();
    if (detail.stocks?.some((stock:any)=>stock.metadata.productionJob===candidate.id && stock.quantity>0 && stock.metadata.condition==="held" && !stock.metadata.rework)) { heldJob=candidate; break; }
  }
  expect(heldJob).toBeTruthy();
  await page.goto(`/production?entity=${entity}&job=${heldJob.id}`);
  await expect(
    page.getByRole("button", { name: "Review held item", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("production-held-only-390.png"),
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Review held item", exact: true })
    .click();
  await expect(dialog.getByText(/Current location:/)).toBeVisible();
  await page.screenshot({
    path: info.outputPath("production-held-review-390.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await page.goto(productionHome);
  await expect(overview).toBeVisible();
  await page.goto(`/more/products/stock-move?entity=${entity}`);
  await expect(page.getByText(/Record goods already moved/)).toBeVisible({timeout:30000});
  await page
    .getByLabel("From", { exact: true })
    .selectOption(data.locations[0].id);
  await page
    .getByLabel("To", { exact: true })
    .selectOption(data.locations[0].id);
  await expect(page.getByText(/Pick a different destination/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("item-master-move-390.png") });
  await page.goto(productionHome);
  await expect(overview).toBeVisible();
  for (const viewport of [
    { width: 360, height: 640 },
    { width: 1440, height: 1000 },
  ]) {
    await page.setViewportSize(viewport);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`production-overview-${viewport.width}.png`),
    });
  }
  await expect(page.locator("[data-nextjs-dialog]")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  // Fault injection wraps the real API: commit succeeds, only the response is lost.
  let lostOperation = "";
  let dropped = false;
  await page.route("**/api/production/workspace", async (route) => {
    if (
      route.request().method() === "POST" &&
      !dropped &&
      route.request().postDataJSON().command.action === "save"
    ) {
      dropped = true;
      lostOperation = route.request().postDataJSON().command.operationId;
      await route.fetch();
      await route.abort("failed");
    } else await route.continue();
  });
  await openWorkerProfile(page, worker);
  await page.getByRole("button", { name: "Send work", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Check save status", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("production-uncertain-390.png"),
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Check save status", exact: true })
    .click();
  await expect(page.locator(".pr-header")).toContainText("Saved");
  expect(lostOperation).toBeTruthy();
  const recovered = await page.evaluate(
    async ({ entity, id }) =>
      (
        await fetch(
          `/api/production/workspace?entity=${entity}&operation=${id}`,
        )
      ).json(),
    { entity, id: lostOperation },
  );
  expect(recovered.status).toBe("committed");
  await page.unroute("**/api/production/workspace");
  await page
    .getByRole("button", { name: "Back to Production", exact: true })
    .click();
  await openWorkerProfile(page, worker);
  await context.setOffline(true);
  await page.getByRole("button", { name: "Send work", exact: true }).click();
  await expect(page.getByText(/Not sent. Reconnect/)).toBeVisible();
  await page.screenshot({
    path: info.outputPath("production-not-sent-390.png"),
    animations: "disabled",
  });
  await context.setOffline(false);
  await page.getByRole("button", { name: "Try saving draft again" }).click();
  await expect(page.locator(".pr-header")).toContainText("Saved");
  expect(errors).toEqual([]);
});
