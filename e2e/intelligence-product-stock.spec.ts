import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";
import { stockOrderLifecycleFixture } from "../scripts/product-stock-order-lifecycle-fixture";
import { pilotEvaluation } from "../scripts/product-stock-pilot-evaluate";
import { dateAdd } from "../lib/intelligence/reports";
import type { Profile } from "../lib/intelligence/product-stock/profile";

const OWNER = "30000000-0000-4000-8000-000000000001";
const BUSINESS = "30000000-0000-4000-8000-000000000002";
const BRANCH = "50000000-0000-4000-8000-000000000004";
const LOCATION = "50000000-0000-4000-8000-000000000005";
const OUTSIDE = "50000000-0000-4000-8000-000000000094";

test("owner checks boutique stock, reviews the evidence and retains an Advertising request", async ({ page, baseURL, playwright }) => {
  const noSession = await playwright.request.newContext({ baseURL });
  expect((await noSession.get(`/api/intelligence/product-stock?view=choices&entity=${BRANCH}`)).status()).toBe(401);
  await noSession.dispose();
  await page.context().setExtraHTTPHeaders({ "x-intelligence-test-token": process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "intelligence-local-test-only" });
  await page.context().addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: baseURL! }]);
  await page.addInitScript(({ owner, business, branch }) => {
    localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({ id: owner, businessId: business, name: "Fixture owner", email: "fixture@example.invalid", role: "owner", source: "development" }));
    sessionStorage.setItem(`threadflo:active-entity:${owner}:${business}`, branch);
  }, { owner: OWNER, business: BUSINESS, branch: BRANCH });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/intelligence");
  await page.getByRole("button", { name: "Product & Stock", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Product & Stock", exact: true })).toBeVisible({ timeout: 90_000 });
  await page.getByRole("combobox", { name: "Inventory location" }).selectOption(LOCATION, { timeout: 15_000 });
  await page.getByText("Inspect selected products", { exact: true }).click();
  await page.getByRole("listbox", { name: "Products to check" }).selectOption({ label: "Slow cotton kurta · pcs" }, { timeout: 15_000 });
  await page.getByRole("button", { name: "Investigate evidence" }).click();
  await expect(page.getByRole("status")).toContainText("Review older stock");
  await page.getByRole("button", { name: "Check stock" }).click();
  const card = page.getByRole("article").filter({ hasText: "Review older stock" });
  await expect(card).toContainText("Slow cotton kurta");
  await card.getByText("Calculations and source records").click();
  await expect(card).toContainText("Historical availability is unavailable");
  await expect(card.getByRole("link", { name: "Open product", exact: true })).toHaveAttribute("href", /\/more\/products\//);
  await card.getByRole("button", { name: "Approve recommendation" }).click();
  await card.getByRole("button", { name: "Request Advertising review" }).click();
  await expect(page.getByRole("status")).toHaveText("Advertising review request saved.");
  await page.reload();
  await card.getByText("Case history", { exact: true }).click();
  await expect(card.getByText(/Advertising review requested/)).toBeVisible();
  for (const width of [360, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect((await page.request.get(`/api/intelligence/product-stock?view=cases&entity=${OUTSIDE}&location=${LOCATION}`)).status()).toBe(403);
  expect((await page.request.post("/api/intelligence/product-stock", { headers: { origin: "https://invalid.example" }, data: { action: "monitor", scopes: [] } })).status()).toBe(403);
  await page.getByText("Review branch monitoring policy", { exact: true }).click();
  await page.getByLabel("Recorded unit", { exact: true }).fill("pcs");
  await page.getByLabel("Stock age in days", { exact: true }).fill("45");
  await page.getByLabel("Minimum available quantity", { exact: true }).fill("3");
  await page.getByLabel("Maximum recorded sales", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Approve branch policy" }).click();
  await expect(page.getByText("Policy revision 1 recorded.")).toBeVisible();
  await page.getByRole("button", { name: "Review location catalogue" }).click();
  await expect(page.getByText(/Catalogue review (queued|complete) · [1-4] scopes checked/)).toBeVisible({ timeout: 40_000 });
  expect(errors).toEqual([]);
});

test("owner follows an overdue Sales order through hold, invoice and cancellation", async ({ page, baseURL }, testInfo) => {
  const fixture = await stockOrderLifecycleFixture();
  try {
    const { primary, other, origin, yesterday, title } = fixture;
    page.setDefaultTimeout(15_000);
    await page.context().setExtraHTTPHeaders({ "x-intelligence-test-token": process.env.THREADFLO_INTELLIGENCE_TEST_TOKEN || "intelligence-local-test-only" });
    await page.context().addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: baseURL! }]);
    await page.addInitScript(({ owner, business, branch }) => {
      localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({ id: owner, businessId: business, name: "Fixture owner", email: "fixture@example.invalid", role: "owner", source: "development" }));
      sessionStorage.setItem(`threadflo:active-entity:${owner}:${business}`, branch);
    }, { owner: OWNER, business: BUSINESS, branch: primary.entity });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const endpoint = "/api/intelligence/product-stock";
    const get = (view: string, scope = primary) => page.request.get(endpoint, { params: { view, ...scope } });
    const post = async (body: object) => {
      const response = await page.request.post(endpoint, { data: { ...primary, ...body } });
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const readProfile = async (scope = primary): Promise<Profile> => {
      const response = await get("profile", scope);
      expect(response.ok(), await response.text()).toBe(true);
      return (await response.json()).profile;
    };
    const readHandoff = (id: string) => page.request.get(endpoint, { params: { view: "advertising-handoff", ...primary, id } });
    const opaque = (value: string) => createHash("sha256").update(value).digest("hex");
    const score = (profile: Profile, unreserved: number) => pilotEvaluation({
      version: "product-stock-pilot-v1", classification: "synthetic", freezeAt: dateAdd(origin, 1) + "T12:00:00Z",
      rows: [{ exactKey: opaque(primary.subject), source: "threadflo", mapped: true, salesReconciled: true,
        commitmentsComplete: profile.commitmentCoverage?.complete, origin, horizon: 1, opening: profile.metrics.available.value,
        demand: profile.projection?.expected?.days[0]?.demand, interval: profile.evaluation?.interval ?? profile.forecast.interval, incoming: [],
        issuedAt: profile.asOf, knownAt: profile.asOf,
        commitments: unreserved ? [{ id: opaque("synthetic order"), on: yesterday, quantity: unreserved, alreadyReserved: false }] : [],
        observed: [{ date: origin, availability: "available", sold: 1, verifiedStockout: false }] }],
    });
    const order = await fixture.create();
    expect(await fixture.quantities(order)).toEqual({ ordered: 6, invoiced: 0, cancelled: 0, held: 0, unreserved: 6 });
    const beforeOtherStore = await readProfile();
    await fixture.create(other, 30);
    expect((await readProfile(other)).metrics.available.value).toBe(50);
    expect((await readProfile(other)).commitmentCoverage?.overdueUnreserved).toBe(30);
    expect((await readProfile()).commitmentCoverage).toEqual(beforeOtherStore.commitmentCoverage);
    expect((await readProfile()).metrics.available.value).toBe(3);
    expect((await get("profile", { ...primary, subject: other.subject })).status()).toBe(403);
    const settings = { unit: primary.unit, horizon: 1, minSlowAge: 1, minSlowAvailable: 1, maxSlowSold: 3 };
    const policy = (revision: number, horizon: number) =>
      post({ action: "policy", audience: "product", subject: primary.subject, revision, settings: { ...settings, horizon } });
    const oneDay = await policy(0, 1);

    await page.setViewportSize({ width: 390, height: 844 });
    const cases = async () => (await (await get("cases")).json()).cases as {
      id: string; revision: number; kind: string; condition_state: string; evidence: Profile; recommendation: { quantity?: number };
    }[];
    const openStock = async () => {
      if (page.url() === "about:blank") {
        await page.goto("/intelligence", { waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: "Product & Stock", exact: true }).click({ timeout: 90_000 });
      } else {
        await page.reload({ waitUntil: "domcontentloaded" });
      }
      await expect(page.getByRole("heading", { name: "Product & Stock", exact: true })).toBeVisible({ timeout: 90_000 });
      await page.getByRole("combobox", { name: "Inventory location" }).selectOption(primary.location, { timeout: 15_000 });
      await page.getByText("Inspect selected products", { exact: true }).click();
      await page.getByRole("listbox", { name: "Products to check" }).selectOption({ label: `${title} · pcs` });
      await page.getByRole("button", { name: "Check stock", exact: true }).click();
      const selected = page.locator(".in-stock-card").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
      await expect(selected).toBeVisible();
      expect(new URL(page.url()).pathname).toBe("/intelligence");
      await expect(page.locator("nextjs-portal").getByText("Runtime Error", { exact: false })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      return selected;
    };
    const reviewForAdvertising = async (caseId: string) => {
      for (const command of ["approve", "handoff"]) {
        const row = (await cases()).find(item => item.id === caseId)!;
        await post({ action: "review", id: row.id, revision: row.revision, command });
      }
      const response = await readHandoff(caseId);
      expect(response.ok(), await response.text()).toBe(true);
      return response.json();
    };
    const capture = async (name: string, selected: Awaited<ReturnType<typeof openStock>>) => {
      const path = testInfo.outputPath(`${name}.png`);
      await selected.screenshot({ path });
      await testInfo.attach(name, { path, contentType: "image/png" });
    };

    let overdueCase: string | undefined;
    for (const stage of [
      { name: "created", change: async () => {}, invoiced: 0, cancelled: 0, held: 0, unreserved: 6, sellable: 3 },
      { name: "partial hold", change: () => fixture.hold(order), invoiced: 0, cancelled: 0, held: 2, unreserved: 4, sellable: 1 },
      { name: "partial invoice", change: () => fixture.invoice(order), invoiced: 1, cancelled: 0, held: 1, unreserved: 4, sellable: 1 },
      { name: "cancelled remainder", change: () => fixture.cancel(order), invoiced: 1, cancelled: 5, held: 0, unreserved: 0, sellable: 2 },
    ]) {
      await test.step(stage.name, async () => {
        await stage.change();
        const quantities = await fixture.quantities(order);
        expect(quantities).toEqual({ ordered: 6, invoiced: stage.invoiced, cancelled: stage.cancelled, held: stage.held, unreserved: stage.unreserved });
        const selected = await openStock();
        const profile = await readProfile();
        expect(profile.metrics.available.value).toBe(stage.sellable);
        expect(profile.metrics.reserved.value).toBe(stage.held);
        expect(profile.metrics.physical.value).toBe(stage.sellable + stage.held);
        expect(profile.commitmentCoverage).toMatchObject({ complete: true, overdueUnreserved: stage.unreserved });
        const timing = stage.unreserved ? "stock_only" : "covered";
        expect(profile.projection).toMatchObject({ complete: !stage.unreserved, timing, overdueUnreserved: stage.unreserved });
        expect(profile.projection?.expected?.days[0]).toMatchObject({ opening: stage.sellable, demand: 1, commitments: 0, balance: stage.sellable - 1 });
        await expect(selected).toContainText(`Available to sell · ${stage.sellable} pcs`);
        await expect(selected).toContainText("Expected demand over 1 day · 1 pcs");
        if (stage.unreserved) {
          await expect(selected.getByText(`Overdue and still unreserved · ${stage.unreserved} pcs.`, { exact: true })).toBeVisible();
          await expect(selected).not.toContainText("covered_in_range");
          await selected.getByText("Calculations and source records", { exact: true }).click();
          await expect(selected).toContainText(`Stock-only balance for today · ${stage.sellable - 1} pcs. This figure excludes overdue unreserved order demand.`);
        } else {
          await expect(selected).not.toContainText("Overdue and still unreserved");
          await selected.getByText("Calculations and source records", { exact: true }).click();
          await expect(selected).toContainText("Projected shortage none in the expected scenario");
        }
        const stockCases = await cases();
        const risk = stockCases.find(item => item.kind === "replenishment_risk" && item.evidence.subject === primary.subject);
        if (stage.unreserved) {
          expect(risk).toMatchObject({ condition_state: "present" });
          expect(risk?.recommendation.quantity).toBeUndefined();
          await expect(page.getByRole("article").filter({ hasText: "Overdue unreserved orders" })).toContainText("Verify the overdue Sales orders and their reservations");
          overdueCase ??= risk!.id;
          expect(risk!.id).toBe(overdueCase);
        } else {
          expect(risk).toMatchObject({ id: overdueCase, condition_state: "clear" });
          await expect(page.getByRole("article").filter({ hasText: "Overdue unreserved orders" })).toContainText("Condition no longer observed");
        }
        await post({ action: "monitor", scopes: [primary] });
        const repeated = await readProfile();
        expect(repeated.commitmentCoverage).toEqual(profile.commitmentCoverage);
        expect(repeated.projection).toEqual(profile.projection);
        expect((await cases()).find(item => item.id === risk?.id)?.revision).toBe(risk?.revision);

        const orderReview = await get("order-review");
        expect(orderReview.ok(), await orderReview.text()).toBe(true);
        expect(await orderReview.json()).toMatchObject({ contract: "product-stock-order-review-v2", scope: primary,
          available: stage.sellable, projectedShortageOn: null, nextArrival: null, authorizedActions: [],
          projectionCoverage: stage.unreserved ? "incomplete" : "verified", overdueUnreserved: stage.unreserved });
        const scored = score(profile, quantities.unreserved);
        expect(scored.stockout.commonEligible).toBe(stage.unreserved ? 0 : 1);
        expect(scored.forecast.evaluated).toBe(stage.unreserved ? 0 : 1);
        expect(scored.stockout.includingAbstention.projection.abstained).toBe(stage.unreserved ? 1 : 0);
        if (stage.name === "created") {
          expect(await reviewForAdvertising(overdueCase!)).toMatchObject({
            contract: "product-stock-advertising-v2", available: 3, shortageOn: null, review: "hold_exposure_for_stock_review",
            projectionCoverage: "incomplete", overdueUnreserved: 6, authorizedActions: [],
          });
          await capture("overdue-staff-screen", selected);
        } else {
          expect((await readHandoff(overdueCase!)).status()).toBe(409);
        }
        if (!stage.unreserved) {
          const slow = (await cases()).find(item => item.kind === "slow_moving" && item.evidence.subject === primary.subject)!;
          expect(await reviewForAdvertising(slow.id)).toMatchObject({
            contract: "product-stock-advertising-v2", available: 2, shortageOn: null, review: "review_exposure",
            projectionCoverage: "verified", overdueUnreserved: 0, authorizedActions: [],
          });
          await capture("reconciled-staff-screen", selected);
        }
        console.log("Product & Stock lifecycle", JSON.stringify({ stage: stage.name, ...quantities, available: stage.sellable, timing,
          balance: profile.projection?.expected?.days[0]?.balance, pilotEligible: scored.stockout.commonEligible,
          pilotAbstained: scored.stockout.includingAbstention.projection.abstained }));
        if (stage.name === "partial hold") {
          const twoDays = await policy(oneDay.revision, 2);
          const tomorrow = dateAdd(origin, 1);
          expect((await readProfile()).projection).toMatchObject({ timing: "stock_only", expected: { shortageOn: tomorrow } });
          const tentativeReview = await get("order-review");
          expect(tentativeReview.ok(), await tentativeReview.text()).toBe(true);
          expect(await tentativeReview.json()).toMatchObject({ projectionCoverage: "incomplete", projectedShortageOn: null, authorizedActions: [] });
          await post({ action: "monitor", scopes: [primary] });
          expect(await reviewForAdvertising(overdueCase!)).toMatchObject({ projectionCoverage: "incomplete", shortageOn: null, authorizedActions: [] });
          await policy(twoDays.revision, 1);
        }
      });
    }
    expect(errors).toEqual([]);
  } finally {
    await fixture.close();
  }
});
