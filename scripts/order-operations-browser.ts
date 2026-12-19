import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { closeIntelligenceDB, intelligenceLocalDB } from "../lib/server/intelligence-database";
import { deliverFailedOrder, entity } from "./order-operations-fixture";

const check = expect.configure({ timeout: 45_000 });

async function main() {
  const db = intelligenceLocalDB();
  assert.ok(db, "Browser acceptance requires the isolated Order Operations database");
  const origin = "http://localhost:3198";
  const output = process.env.THREADFLO_ORDER_OPS_BROWSER_OUTPUT ?? "/private/tmp/threadflo-order-browser-evidence";
  await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 920 },
      extraHTTPHeaders: { "x-intelligence-test-token": "intelligence-local-test-only" } });
    page.setDefaultTimeout(45_000);
    const errors: string[] = [];
    const failedAPI: number[] = [];
    const externalRequests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("response", response => {
      if (response.url().includes("/api/intelligence/order-operations") && response.status() >= 400) failedAPI.push(response.status());
    });
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      externalRequests.push(url.hostname);
      return route.abort();
    });
    await page.goto(origin + "/login?next=%2Fintelligence%3Fview%3Dorders");
    const show = page.getByRole("button", { name: "Show password", exact: true });
    const hide = page.getByRole("button", { name: "Hide password", exact: true });
    await check(show).toBeVisible();
    for (let index = 0; index < 12 && !await hide.count(); index++) {
      await show.click();
      await page.waitForTimeout(200);
    }
    await check(hide).toBeVisible();
    await page.getByLabel("Email", { exact: true }).fill("order-staff@example.invalid");
    await page.getByLabel("Password", { exact: true }).fill("synthetic-local-password");
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForFunction(() => Boolean(localStorage.getItem("satvaseekr-dev-auth-user")));
    await page.evaluate(branch => {
      const user = JSON.parse(localStorage.getItem("satvaseekr-dev-auth-user")!);
      sessionStorage.setItem(`threadflo:active-entity:${user.id}:${user.businessId}`, branch);
    }, entity);

    await page.goto(origin + "/intelligence?view=orders");
    await check(page.getByRole("heading", { name: "Order Operations", exact: true })).toBeVisible();
    await check(page.getByRole("button", { name: "Orders", exact: true })).toHaveAttribute("aria-current", "page");
    await page.getByRole("button", { name: "Reconcile all orders", exact: true }).click();
    await check(page.getByRole("status")).toContainText("Reviewed 7 orders");
    const failed = page.getByRole("button", { name: /SO\/ORDER-FAILED.*unsuccessful delivery attempt/ });
    await failed.click();
    const selected = page.getByRole("region", { name: "Selected case" });
    await check(selected.getByText("Whether the reported reason was independently confirmed", { exact: true })).toBeVisible();
    await check(page.getByRole("link", { name: "Open exact Sales order" })).toHaveAttribute("href", /\/sales\/orders\?id=/);
    await page.getByText(/shipment shipment-12/).click();
    await check(page.getByText(/as reported by the carrier/)).toBeVisible();
    await selected.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(output, "01-failed-delivery-desktop.png") });

    await selected.getByRole("button", { name: "Review recommendation" }).click();
    await selected.getByRole("button", { name: "Approve synthetic reattempt" }).click();
    await selected.getByRole("button", { name: "Run synthetic reattempt" }).click();
    await check(selected.getByText(/outcome uncertain/)).toBeVisible();
    await selected.getByRole("button", { name: "Check provider acknowledgement" }).click();
    await check(selected.getByText(/^Provider receipt fixture-ndr-/)).toBeVisible();
    await check(selected.getByText(/^Outcome verified/)).toHaveCount(0);

    await deliverFailedOrder(db);
    await page.getByRole("button", { name: "Recheck order evidence", exact: true }).click();
    await check(selected.getByText(/Outcome verified.*fixture-proof-of-delivery/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await selected.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(output, "02-verified-delivery-mobile.png") });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole("button", { name: /SO\/ORDER-NEXT.*unsuccessful delivery attempt/ }).click();
    await check(selected.getByText(/A prior reattempt was acknowledged/)).toBeVisible();
    assert.deepEqual(errors, []);
    assert.deepEqual(failedAPI, []);
    assert.deepEqual(externalRequests, []);
    console.log("PASS signed-in Orders view, persisted monitoring, investigation, timeout, acknowledgement, verified delivery and comparable learning");
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(closeIntelligenceDB);
