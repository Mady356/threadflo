import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import type { VisitRecord } from "../lib/threadflo/sales-visit";

type SavedVisit = Omit<VisitRecord, "events"> & { events: { id: string; kind: string }[] };

async function readVisit(request: APIRequestContext, id: string): Promise<SavedVisit> {
  const response = await request.get("/api/sales/visits", { params: { id } });
  expect(response.ok(), "Read the saved visit: " + response.status()).toBe(true);
  return response.json();
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name + ".png");
  await page.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

test.beforeEach(async ({ context, baseURL }) => {
  const token = process.env.THREADFLO_SALES_TEST_TOKEN;
  test.skip(!token, "Requires the isolated local Sales fixture");
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await context.setExtraHTTPHeaders({ "x-sales-test-token": token! });
  await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: baseURL! }]);
  await context.addInitScript(() => {
    localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({
      id: "20000000-0000-4000-8000-000000000001",
      businessId: "20000000-0000-4000-8000-000000000002",
      name: "Test operator", email: "sales-fixture@example.invalid",
      role: "owner", source: "development",
    }));
  });
});

test("connected Sales catalogue, persisted cart, exact stock, lost invoice acknowledgement and sharing", async ({ page, context }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const id = randomUUID();
  const inventory = page.getByRole("region", { name: "Inventory" });
  await page.goto("/sales?visit=" + id);
  const search = inventory.getByRole("textbox", { name: "Search sales inventory" });
  await expect(search).toBeVisible({ timeout: 45_000 });
  await search.fill("ST-019");
  // Repeated native fixture runs may create another product with the same title.
  const card = inventory.locator("article").filter({
    has: page.getByRole("button", { name: "Add ST-019", exact: true, disabled: false }),
  }).first();
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 780 }, { width: 1440, height: 1000 }]) {
    await page.setViewportSize(viewport);
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(inventory.getByRole("button", { name: "Scan sales item" })).toBeVisible();
    await expect(card.getByRole("button", { name: "View ST-019", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await capture(page, info, "sales-catalogue-" + viewport.width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const pass = card.getByRole("button", { name: "Pass on ST-019", exact: true });
  await pass.click();
  await expect(pass).toHaveAttribute("aria-pressed", "true");
  await card.getByRole("button", { name: "Save ST-019 for customer" }).click();
  const customer = page.getByRole("dialog", { name: "Choose customer" });
  await customer.getByLabel("Search name, phone or customer code").fill("9999999000");
  await customer.getByRole("button", { name: /Meena fixture.*9000/ }).click();
  await customer.getByRole("button", { name: "Use Meena fixture", exact: true }).click();
  await expect(card.getByRole("button", { name: "Save ST-019 for customer" })).toHaveAttribute("aria-pressed", "true");
  await expect(pass).toHaveAttribute("aria-pressed", "false");
  await card.getByRole("button", { name: "Add ST-019", exact: true }).click();
  await expect.poll(async () => {
    const res = await context.request.get("/api/sales/visits", { params: { id } });
    if (!res.ok()) return null;
    const record: SavedVisit = await res.json();
    const line = record.document.document.lines[0];
    return line && [line.name, Number(line.qty), record.document.reactions[line.pid!], record.document.document.h.customer_name];
  }, { timeout: 30_000 }).toEqual(["ST-019", 1, "like", "Meena fixture"]);
  await page.reload();
  await page.getByRole("button", { name: /1 pcs · View cart/ }).click();
  const cart = page.getByRole("dialog", { name: "Cart", exact: true });
  await expect(cart.getByLabel("Cart quantity ST-019")).toHaveText("1");
  await capture(page, info, "sales-cart");
  await cart.getByRole("button", { name: "Continue to invoice checkout" }).click();

  const checkout = page.getByRole("region", { name: "Invoice checkout" });
  const reviewButton = checkout.getByRole("button", { name: "Review invoice", exact: true });
  await expect(reviewButton).toBeDisabled();
  await checkout.getByRole("button", { name: "Select exact piece · ST-019" }).click();
  const picker = page.getByRole("dialog", { name: "Select piece or lot" });
  await picker.getByRole("button", { name: /Lot ·/ }).click();
  // Regression: Finalize pressed while an autosave is on the wire must send its
  // own confirmation, not report a replay of that save as the issued invoice.
  let releaseSave!: () => void, saveHeld!: () => void;
  const saveReleased = new Promise<void>(resolve => { releaseSave = resolve; });
  const saveOnWire = new Promise<void>(resolve => { saveHeld = resolve; });
  const savePattern = "**/api/sales/visits";
  await page.route(savePattern, async route => {
    const req = route.request();
    const data = req.method() === "POST" ? req.postDataJSON() : null;
    if (data?.id === id && data.action === "save") { saveHeld(); await saveReleased; }
    return route.fallback();
  });
  await checkout.getByRole("group", { name: "Payment method" }).getByRole("button", { name: "UPI" }).click();
  await expect(reviewButton).toBeEnabled();
  await capture(page, info, "sales-checkout");
  await reviewButton.click();
  const review = page.getByRole("dialog", { name: "Review invoice", exact: true });
  await expect(review).toContainText("ST-019");
  await expect(review).toContainText("₹1,250");

  let operation = "";
  let status = 0;
  let error = "";
  const pattern = "**/api/sales/visits";
  await page.route(pattern, async route => {
    const req = route.request();
    const data = req.method() === "POST" ? req.postDataJSON() : null;
    if (data?.id !== id || data.action !== "confirm") return route.fallback();
    expect(operation, "A single original confirmation").toBe("");
    operation = data.eventId;
    const response = await route.fetch();
    status = response.status();
    if (!response.ok()) error = await response.text();
    await route.abort("connectionreset");
  });
  try {
    await Promise.race([saveOnWire, new Promise((_, reject) =>
      setTimeout(() => reject(Error("No autosave reached the network after the payment edit")), 15_000))]);
    await review.getByRole("button", { name: "Finalize invoice" }).click();
    setTimeout(releaseSave, 1_000);
    const recovery = page.locator(".tf-invoice-safeguard");
    await expect(recovery).toBeVisible({ timeout: 30_000 });
    expect(status, error).toBe(200);
    await expect(recovery).toContainText("ST-019");
    await capture(page, info, "sales-invoice-recovery");
    await recovery.getByRole("button", { name: "Check invoice status" }).click();
    await expect(recovery).toHaveCount(0);
  } finally {
    releaseSave();
    await page.unroute(pattern);
    await page.unroute(savePattern);
  }
  const record = await readVisit(context.request, id);
  expect(record.status).toBe("confirmed");
  expect([Number(record.total), Number(record.paid)]).toEqual([1250, 1250]);
  expect(record.events.filter(event => event.id === operation)).toHaveLength(1);
  expect(record.lines?.map(line => [line.snapshot.name, Number(line.handed)])).toEqual([["ST-019", 1]]);
  expect(record.receipts?.filter(receipt => Number(receipt.amount) === 1250 && receipt.mode === "UPI")).toHaveLength(1);

  await page.goto("/sales?visit=" + id);
  await expect(page.getByRole("heading", { name: "Invoice", exact: true }).first()).toBeVisible();
  await capture(page, info, "sales-confirmed");
  const pdf = await context.request.get("/api/sales/visits/" + id + "/invoice");
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

  const handoffs: { text?: string; files: { name: string; type: string; size: number }[] }[] = [];
  await page.exposeFunction("receiveSalesShare", (data: typeof handoffs[number]) => { handoffs.push(data); });
  await page.evaluate(() => {
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", { configurable: true, value: async (data: ShareData) => {
      await (window as Window & { receiveSalesShare: (payload: unknown) => Promise<void> }).receiveSalesShare({
        text: data.text, files: (data.files || []).map(({ name, type, size }) => ({ name, type, size })),
      });
    } });
  });
  await page.locator(".sales-v2-service-record-footer").getByRole("button", { name: "Share", exact: true }).click();
  const options = page.getByRole("dialog", { name: "Share invoice", exact: true });
  await options.getByRole("button", { name: "Share with customer" }).click();
  const share = page.getByRole("dialog", { name: "Share sale", exact: true });
  await expect(share.getByRole("checkbox", { name: /Sale invoice pages/ })).toHaveAttribute("aria-checked", "true");
  await share.getByRole("checkbox", { name: /Threadflo record link/ }).click();
  await expect(share.getByRole("status")).toContainText("1 file ready", { timeout: 30_000 });
  await capture(page, info, "sales-share");
  expect(handoffs).toHaveLength(0);
  await share.getByRole("button", { name: "Share", exact: true }).click();
  await expect(share).toHaveCount(0);
  expect(handoffs).toHaveLength(1);
  expect(handoffs[0].files).toHaveLength(1);
  expect(handoffs[0].files[0]).toMatchObject({ type: "image/png", name: expect.stringMatching(/_page-01\.png$/) });
  expect(handoffs[0].files[0].size).toBeGreaterThan(0);
  expect(handoffs[0].text).toContain("visit=" + id);

  await page.evaluate(() => Object.defineProperty(navigator, "share", { configurable: true, value: async () => {
    throw new DOMException("Cancelled", "AbortError");
  } }));
  await options.getByRole("button", { name: "Share with customer" }).click();
  await expect(share.getByRole("status")).toContainText("1 file ready", { timeout: 30_000 });
  await share.getByRole("button", { name: "Share", exact: true }).click();
  await expect(share).toBeVisible();
  expect((await readVisit(context.request, id)).revision).toBe(record.revision);
  expect(errors).toEqual([]);
});

test("connected Sales collection eligibility, return review and recoverable exchange draft", async ({ page, context }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  const records: VisitRecord[] = [];
  let pickup: VisitRecord | undefined;
  let source: VisitRecord | undefined;
  for (let cursor = 0; !pickup || !source; cursor += 50) {
    const response = await context.request.get("/api/sales/visits", { params: { cursor } });
    expect(response.ok(), "Read the isolated native fixture").toBe(true);
    const batch: VisitRecord[] = (await response.json()).visits;
    records.push(...batch);
    pickup = records.find(visit => !visit.fulfilled && visit.document.document.lines.some(line => line.name === "Later pickup"));
    source = records.find(visit => Number(visit.returned) === 0 && visit.document.document.lines.some(line => line.name === "Preview saree"));
    if (batch.length < 50) break;
  }
  if (!pickup || !source) throw Error("Seed the local Sales connected fixture with test:sales:connected.");
  await page.goto("/sales/record-sale?visit=" + pickup.id + "&action=collection");
  const collection = page.getByRole("dialog", { name: "Record collection" });
  const handover = collection.getByRole("button", { name: "Record handover", exact: true });
  await expect(handover).toBeDisabled();
  await collection.getByRole("button", { name: "Select all ready (1)" }).click();
  await expect(collection.getByLabel("Quantity to hand over")).toHaveValue("1");
  await expect(handover).toBeEnabled();
  await capture(page, info, "sales-collection");

  await page.goto("/sales/sales-returns");
  await expect(page.getByPlaceholder("Customer, mobile or bill number")).toBeVisible();
  await capture(page, info, "sales-return-picker");
  await page.goto("/sales/sales-returns?visit=" + source.id);
  await page.getByRole("button", { name: "+ Add to return" }).click();
  await expect(page.getByLabel("Return quantity · Preview saree")).toHaveValue("1");
  await page.getByRole("group", { name: "Condition · Preview saree" }).getByRole("button", { name: "Saleable", exact: true }).click();
  await expect(page.getByRole("button", { name: "Review return", exact: true })).toBeEnabled();
  await capture(page, info, "sales-return-review");

  const exchangeUrl = "/sales/sales-returns?visit=" + source.id + "&mode=exchange";
  await page.goto(exchangeUrl);
  const exchange = page.getByRole("region", { name: "Exchange item" });
  await exchange.getByRole("button", { name: "+ Add to exchange" }).click();
  await exchange.getByRole("group", { name: "Returned item condition" }).getByRole("button", { name: "Saleable", exact: true }).click();
  await exchange.getByRole("button", { name: "Choose replacement", exact: true }).click();
  await exchange.getByRole("textbox", { name: "Search replacement products" }).fill("KS-208");
  await exchange.getByRole("button", { name: /KS-208/, disabled: false }).first().click();
  const saved = page.waitForResponse(response => {
    const req = response.request();
    if (new URL(response.url()).pathname !== "/api/sales/visits" || req.method() !== "POST") return false;
    const data = req.postDataJSON();
    return data.action === "save" && data.document.exchange?.sourceId === source.id &&
      data.document.document.lines.some((line: { name: string }) => line.name === "KS-208");
  });
  await exchange.getByRole("button", { name: "Use replacement", exact: true }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  const savedId = response.request().postDataJSON().id;
  const draft = await readVisit(context.request, savedId);
  expect(draft.status).toBe("active");
  expect(draft.document.exchange?.sourceId).toBe(source.id);
  expect(draft.document.exchange?.lines[0]).toMatchObject({ quantity: 1, condition: "Sellable" });
  expect(draft.document.document.lines[0]).toMatchObject({ name: "KS-208", qty: 1 });
  expect(draft.document.document.lines[0].stockId).toBeTruthy();
  await page.goto("/sales");
  await page.goto(exchangeUrl);
  await expect(exchange.getByRole("button", { name: "Change replacement" })).toContainText("KS-208");
  await expect(exchange.getByRole("button", { name: "Saleable", exact: true })).toHaveAttribute("aria-pressed", "true");
  await capture(page, info, "sales-exchange-restored");
  expect((await readVisit(context.request, source.id)).revision).toBe(source.revision);
  expect((await readVisit(context.request, pickup.id)).revision).toBe(pickup.revision);
  expect(errors).toEqual([]);
});
