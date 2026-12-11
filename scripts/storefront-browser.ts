/** Signed-in local acceptance. Uses the ticket session route, never injects browser auth headers. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import pg from "pg";
import { DEFAULT_STOREFRONT_SCOPE, createStorefrontFixtures } from "../lib/intelligence/storefront/fixtures";

type LocalSession = { origin: string; ticket: string; database: string };
type Result = { name: string; status: "PASS" | "FAIL"; evidence?: unknown; error?: string };
const output = process.env.STOREFRONT_BROWSER_OUTPUT || join(tmpdir(), "threadflo-storefront-evidence");
const sessionFile = process.env.THREADFLO_STOREFRONT_SESSION_FILE || join(output, "local-session.json");
const session: LocalSession = JSON.parse(readFileSync(sessionFile, "utf8"));
const origin = process.env.STOREFRONT_BROWSER_ORIGIN || session.origin || "http://localhost:3198";
const ticket = process.env.THREADFLO_STOREFRONT_SESSION_TICKET || session.ticket;
assert.ok(["localhost", "127.0.0.1"].includes(new URL(origin).hostname), "Browser acceptance requires loopback");
assert.ok(ticket, "Start storefront-dev.mts first to create the local session ticket");
const safeError = (value: unknown) => String(value).replaceAll(ticket, "[redacted local ticket]").replaceAll(session.database || "[no-database]", "[redacted local database]").replace(/(cookie|authorization|x-intelligence-test-token):[^\n]+/gi, "$1: [redacted]");
mkdirSync(output, { recursive: true });
let entity = DEFAULT_STOREFRONT_SCOPE.entityId;
const API = "/api/intelligence/storefront";
const results: Result[] = [], screenshots: string[] = [], pageErrors: string[] = [], externalRequests: string[] = [], consoleErrors: string[] = [], failedResponses: Array<{ path: string; status: number }> = [];
const fixtures = createStorefrontFixtures();
let choices: { pages: Array<{ id: string; scenarioId?: string; label: string }>; investigations: Array<{ objective: string; status: string }> };

async function main() {
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, timezoneId: "America/Los_Angeles" });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on("pageerror", error => pageErrors.push(safeError(error.message)));
  page.on("response", response => { if (response.status() >= 400) failedResponses.push({ path: new URL(response.url()).pathname, status: response.status() }); });
  page.on("console", message => { if (["error", "warning"].includes(message.type())) consoleErrors.push(safeError(message.text())); });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin && !["data:", "blob:"].includes(url.protocol)) {
      externalRequests.push(`${url.origin}${url.pathname}`); return route.abort();
    }
    return route.continue();
  });
  const shot = async (name: string) => { await page.screenshot({ path: join(output, name), fullPage: false }); screenshots.push(name); };
  const check = async (name: string, work: () => Promise<unknown>) => {
    try { const evidence = await work(); results.push({ name, status: "PASS", evidence }); console.log(`PASS ${name}`); }
    catch (error) { results.push({ name, status: "FAIL", error: error instanceof Error ? safeError(error.message) : "Check failed" }); console.error(`FAIL ${name}: ${error instanceof Error ? safeError(error.message) : "Check failed"}`); }
  };
  const postResponse = (action: string) => page.waitForResponse(response => {
    const request = response.request();
    if (new URL(response.url()).pathname !== API || request.method() !== "POST") return false;
    try { return request.postDataJSON()?.action === action; } catch { return false; }
  }, { timeout: 180000 });
  const waitSettled = () => page.locator(".sf-progress").waitFor({ state: "hidden", timeout: 180000 });
  const investigate = async (scenarioId: string, options: { readOnly?: boolean; suffix?: string } = {}) => {
    const fixture = fixtures.find(scenario => scenario.id === scenarioId)!;
    const choice = choices.pages.find(candidate => candidate.scenarioId === scenarioId || candidate.id === fixture.request.target.pageId);
    assert.ok(choice, "The selected fixture page is available through the authorized choices API");
    await page.getByLabel("Product or collection", { exact: true }).selectOption(choice.id);
    let objective = fixture.request.objective + (options.suffix || "");
    if (!options.readOnly && choices.investigations.some(row => row.objective === objective && ["accepted", "rejected", "restored"].includes(row.status))) objective += ` Please repeat this local check (${Date.now()}).`;
    await page.getByLabel("Shopping objective", { exact: true }).fill(objective);
    await page.getByText("Inspect only — do not create changes", { exact: true }).locator("input").setChecked(Boolean(options.readOnly));
    const pending = postResponse("investigate");
    await page.getByRole("button", { name: options.readOnly ? "Inspect storefront" : "Run investigation", exact: true }).click();
    const response = await pending;
    assert.equal(response.status(), 200, "The authorized investigation API returns successfully");
    const detail = await response.json();
    await waitSettled();
    await page.locator(`.sf-investigation[data-investigation-id="${detail.id}"]`).waitFor();
    return detail;
  };
  const review = async (button: string, expected: string) => {
    const pending = postResponse("review");
    await page.getByRole("button", { name: button, exact: true }).click();
    const response = await pending;
    assert.equal(response.status(), 200, "A valid review action succeeds");
    const next = await response.json();
    assert.equal(next.status, expected);
    await waitSettled();
    assert.equal(await page.locator(".sf-investigation").getAttribute("data-investigation-status"), expected);
    return next;
  };
  let fitId = "", discoveryId = "";
  try {
    await check("Unauthenticated requests cannot read storefront investigations", async () => {
      const response = await context.request.get(`${origin}${API}?entity=${entity}`);
      assert.equal(response.status(), 401);
      return { status: response.status(), credential_injection: false };
    });
    await check("Normal ticket sign-in opens the Storefront Intelligence area", async () => {
      await page.goto(`${origin}/api/intelligence/storefront/session?${new URLSearchParams({ ticket })}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Make the shopping task easier.", exact: true }).waitFor({ timeout: 120000 });
      entity = await page.getByLabel("Intelligence store", { exact: true }).inputValue();
      const response = await context.request.get(`${origin}${API}?entity=${entity}`);
      assert.equal(response.status(), 200); choices = await response.json();
      assert.ok(choices.pages.length >= 11);
      assert.equal(await page.getByRole("button", { name: "Storefront", exact: true }).getAttribute("aria-current"), "page");
      assert.match(page.url(), /\/intelligence\?view=storefront/);
      await shot("storefront-task-desktop.png");
      return { page_title: await page.title(), page: "/intelligence?view=storefront", choices: choices.pages.length, signed_in_through: "ticket route and ordinary cookies" };
    });
    assert.ok(choices!, "Signed-in choices are required for the remaining acceptance checks");
    await check("Fit task produces a sourced working preview and retains variant/cart behavior", async () => {
      const detail = await investigate("fit-measured"); fitId = detail.id;
      assert.equal(detail.plan.decision, "preview"); assert.equal(detail.verification.passed, true);
      assert.ok(detail.verification.original.every((run: { taskCompleted: boolean }) => !run.taskCompleted));
      assert.ok(detail.verification.proposed.every((run: { taskCompleted: boolean }) => run.taskCompleted));
      const truth = fixtures.find(s => s.id === "fit-measured")!.bundle.products[0];
      const selected = truth.variants[0], alternate = truth.variants[1], measurement = selected.measurements[0];
      const preview = page.frameLocator('iframe[title="Proposed storefront preview"]');
      await preview.locator("[data-fit-information]").waitFor();
      assert.match(await preview.locator("[data-fit-information]").innerText(), new RegExp(`${measurement.minCm}.*${measurement.maxCm} cm`));
      assert.equal(await preview.locator("[data-fit-information]").getAttribute("data-variant-id"), selected.id);
      await preview.locator("[data-reset-cart]").click();
      await preview.locator("[data-variant-select]").selectOption(alternate.id);
      assert.equal(await preview.locator("[data-fit-information]").count(), 0, "A measurement cannot be borrowed from another colourway");
      assert.equal(await preview.locator("[data-product-view] [data-price]").getAttribute("data-price-minor"), String(alternate.pricePaise));
      assert.equal(await preview.locator("[data-add-cart]").isDisabled(), true);
      await preview.locator("[data-variant-select]").selectOption(selected.id);
      assert.equal(await preview.locator("[data-variant-select]").inputValue(), selected.id);
      assert.equal(await preview.locator("[data-add-cart]").isEnabled(), true);
      assert.equal(await preview.locator("[data-product-view] [data-availability]").getAttribute("data-available"), String(selected.available));
      await preview.locator("[data-add-cart]").click();
      assert.equal(await preview.locator("[data-cart-line]").getAttribute("data-variant-id"), selected.id);
      assert.equal(await preview.locator("[data-cart-line]").getAttribute("data-price-minor"), String(selected.pricePaise));
      await page.getByRole("button", { name: "Compare", exact: true }).click();
      assert.equal(await page.locator(".sf-preview-grid iframe").count(), 2);
      await page.locator(".sf-preview-section").scrollIntoViewIfNeeded(); await shot("storefront-compare-desktop.png");
      await page.getByRole("button", { name: "Original", exact: true }).click();
      const original = page.frameLocator('iframe[title="Original storefront preview"]');
      await original.locator("[data-variant-select]").waitFor(); assert.equal(await original.locator("[data-fit-information]").count(), 0);
      await page.getByRole("button", { name: "Proposed", exact: true }).click();
      await page.locator(".sf-preview-section").scrollIntoViewIfNeeded(); await shot("storefront-fit-preview-desktop.png");
      await page.getByText("Product evidence and change details", { exact: true }).click();
      assert.ok((await page.locator("#sf-source-evidence").innerText()).includes(measurement.sourceId));
      return { id: fitId, original_task_completed: false, proposed_task_completed: true, fit_cm: [measurement.minCm, measurement.maxCm], exact_measurement_source_retained: true, different_colourway_price_and_stock_preserved: true, test_cart: "passed" };
    });
    await check("The merchant can accept a local preview and restore the original", async () => {
      const accepted = await review("Accept local preview", "accepted");
      assert.ok(accepted.history.some((row: { event: string }) => row.event === "preview_accept"));
      const restored = await review("Restore original", "restored");
      assert.ok(restored.history.some((row: { event: string }) => row.event === "preview_restore"));
      assert.equal(await page.locator('iframe[title="Original storefront preview"]').count(), 1);
      return { accepted: true, restored: true, live_publication: false, review_history_preserved: true };
    });
    await check("Mobile discovery filters only verified purchasable colourways", async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      const detail = await investigate("discovery-mobile"); discoveryId = detail.id;
      assert.equal(detail.plan.decision, "preview"); assert.equal(detail.verification.passed, true);
      await page.getByRole("button", { name: "Mobile", exact: true }).click();
      const preview = page.frameLocator('iframe[title="Proposed storefront preview"]');
      await preview.locator("[data-closure-filter]").selectOption("adjustable");
      await preview.locator("[data-available-only]").check();
      const cards = preview.locator("[data-product-card]"); assert.ok(await cards.count() > 0);
      const bundle = fixtures.find(s => s.id === "discovery-mobile")!.bundle;
      for (const card of await cards.all()) {
        const id = await card.getAttribute("data-variant-id");
        const variant = bundle.products.flatMap(product => product.variants).find(row => row.id === id)!;
        assert.equal(variant.closure.value, "adjustable"); assert.equal(variant.closure.state, "verified"); assert.ok(variant.available > 0);
        assert.equal(await card.getAttribute("data-price-minor"), String(variant.pricePaise));
      }
      await page.locator(".sf-preview-section").scrollIntoViewIfNeeded(); await shot("storefront-discovery-filter-mobile.png");
      await cards.first().locator("[data-open-product]").click();
      assert.match(await preview.locator("[data-closure-information]").innerText(), /adjustable/i);
      await preview.locator("[data-add-cart]").click(); assert.equal(await preview.locator("[data-cart-line]").count(), 1);
      await page.locator(".sf-preview-section").scrollIntoViewIfNeeded(); await shot("storefront-discovery-mobile.png");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2); assert.equal(wide, false, "Mobile Intelligence layout does not overflow horizontally");
      return { id: discoveryId, verified_available_colourways_found: true, unknown_and_sold_out_excluded: true, mobile_cart: "passed", screen: "390x844" };
    });
    await check("The merchant can request revision and reject a preview", async () => {
      await page.getByLabel("Review note", { exact: true }).fill("Please keep the verified closure explanation beside the filter.");
      const revised = await review("Request revision", "revision_requested");
      assert.ok(revised.history.some((row: { event: string }) => row.event === "preview_revise"));
      assert.equal(await page.getByRole("button", { name: "Accept local preview", exact: true }).isDisabled(), true);
      const rejected = await review("Reject preview", "rejected");
      assert.ok(rejected.history.some((row: { event: string }) => row.event === "preview_reject"));
      return { revision_feedback_saved: true, rejected: true, live_store_changed: false };
    });
    await check("Reopening an earlier investigation retains its evidence and review history", async () => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Make the shopping task easier.", exact: true }).waitFor();
      await page.locator(`.sf-history button[data-investigation-id="${fitId}"]`).click(); await waitSettled();
      assert.equal(await page.locator(".sf-investigation").getAttribute("data-investigation-id"), fitId);
      assert.equal(await page.locator(".sf-investigation").getAttribute("data-investigation-status"), "restored");
      await page.getByText("Investigation history", { exact: true }).click();
      assert.match(await page.locator(".sf-investigation").innerText(), /preview restore/);
      return { id: fitId, persisted_after_reload: true, original_restored: true };
    });
    await check("Read-only inspection works independently of editing", async () => {
      const detail = await investigate("fit-measured", { readOnly: true });
      assert.equal(detail.readOnly, true); assert.equal(detail.plan.proposed, null); assert.equal(detail.plan.operations.length, 0);
      assert.equal(await page.getByRole("button", { name: "Accept local preview", exact: true }).isDisabled(), true);
      assert.equal(await page.locator('iframe[title="Original storefront preview"]').count(), 1);
      return { inspection: true, proposed_operations: 0, approval_disabled: true };
    });
    await check("Missing, unverified, wrong-variant, excluded, visible and conflicting fit evidence are handled", async () => {
      const cases: Array<[string, string]> = [["fit-missing", "needs_evidence"], ["fit-unverified", "needs_evidence"], ["fit-other-variant", "needs_evidence"], ["fit-excludes", "unsupported_fit"], ["fit-already-visible", "no_change"], ["fit-conflicting", "conflict"], ["fit-stale", "needs_evidence"], ["fit-storefront-conflict", "conflict"]];
      const observed = [];
      for (const [scenario, expected] of cases) {
        const detail = await investigate(scenario); assert.equal(detail.plan.decision, expected); assert.equal(detail.plan.proposed, null);
        if (["needs_evidence", "conflict"].includes(expected)) assert.ok(detail.plan.missingInformation.length > 0);
        observed.push({ scenario, decision: detail.plan.decision, requests: detail.plan.missingInformation.length });
      }
      await page.locator(".sf-result-heading").scrollIntoViewIfNeeded(); await shot("storefront-conflicting-evidence-mobile.png");
      return observed;
    });
    if (session.database) {
      const url = new URL(session.database); assert.ok(["localhost", "127.0.0.1"].includes(url.hostname), "Fault injection must use the disposable local database");
      const db = new pg.Pool({ connectionString: session.database });
      try {
        await check("Changed evidence prevents stale preview acceptance", async () => {
          const detail = await investigate("fit-measured", { suffix: ` Please repeat the fit check before choosing (${Date.now()}).` });
          assert.equal(detail.verification.passed, true);
          const { rows: [source] } = await db.query("select bundle from storefront_fixture.catalogues where entity_id=$1 and page_id=$2", [entity, detail.pageId]);
          const changed = structuredClone(source.bundle); changed.revision += ":browser-stale"; changed.products[0].variants[0].pricePaise += 1000;
          const updated = await db.query("update storefront_fixture.catalogues set bundle=$1 where entity_id=$2 and page_id=$3", [JSON.stringify(changed), entity, detail.pageId]);
          assert.equal(updated.rowCount, 1, "The fault targets exactly the signed-in active store");
          const proofResponse = await context.request.get(`${origin}${API}?entity=${entity}&id=${detail.id}`);
          assert.equal(proofResponse.status(), 200); const proof = await proofResponse.json(); assert.equal(proof.stale, true, "Fresh API reads observe the changed evidence");
          try {
            await page.locator(`.sf-history button[data-investigation-id="${detail.id}"]`).click(); await waitSettled();
            await page.getByText("Product evidence changed after this preview was generated. Revalidate it before acceptance.", { exact: true }).waitFor();
            assert.equal(await page.getByRole("button", { name: "Accept local preview", exact: true }).isDisabled(), true);
            const response = await context.request.post(`${origin}${API}`, { data: { action: "review", entity, id: detail.id, revision: detail.revision, decision: "accept", requestId: randomUUID() } });
            assert.equal(response.status(), 409);
            await page.locator(".sf-warning").scrollIntoViewIfNeeded(); await shot("storefront-stale-review-mobile.png");
            return { stale_banner: true, acceptance_disabled: true, server_rejection_status: 409 };
          } finally { await db.query("update storefront_fixture.catalogues set bundle=$1 where entity_id=$2 and page_id=$3", [JSON.stringify(source.bundle), entity, detail.pageId]); }
        });
        await check("Independent verification rejects a deliberately incorrect proposed fit", async () => {
          const detail = await investigate("fit-measured", { suffix: ` Please inspect the proposed measurement (${Date.now()}).` });
          assert.equal(detail.verification.passed, true);
          const faulty = structuredClone(detail.plan); const section = faulty.proposed.pages.flatMap((row: { informationSections: unknown[] }) => row.informationSections).find((row: { measurement?: unknown }) => row.measurement);
          assert.ok(section); section.measurement.maxCm = 59;
          const updated = await db.query("update storefront_fixture.investigations set plan=$1 where id=$2 and entity_id=$3", [JSON.stringify(faulty), detail.id, entity]);
          assert.equal(updated.rowCount, 1, "The deliberate fault targets the active-store investigation");
          const proofResponse = await context.request.get(`${origin}/api/intelligence/storefront/preview?${new URLSearchParams({ entity, id: detail.id, version: "proposed" })}`);
          assert.equal(proofResponse.status(), 200); assert.match(await proofResponse.text(), /"maxCm"\s*:\s*59/, "The actual authorized preview contains the deliberate fault");
          const pending = postResponse("verify"); await page.getByRole("button", { name: "Revalidate preview", exact: true }).click();
          const response = await pending; assert.equal(response.status(), 200); const rejected = await response.json(); await waitSettled();
          assert.equal(rejected.verification.passed, false); assert.ok(rejected.verification.checks.some((row: { passed: boolean }) => !row.passed));
          assert.equal(await page.getByRole("button", { name: "Accept local preview", exact: true }).isDisabled(), true);
          await page.locator(".sf-detail-grid").scrollIntoViewIfNeeded(); await shot("storefront-faulty-preview-rejected.png");
          return { deliberate_fault: "wrong fit range in local proposed document", rejected: true, acceptance_disabled: true };
        });
      } finally { await db.end(); }
    }
    await check("Keyboard controls, client errors and network boundaries", async () => {
      await page.getByLabel("Shopping objective", { exact: true }).focus(); await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.type), "checkbox");
      assert.equal(pageErrors.length, 0, "No unhandled browser exception"); assert.equal(externalRequests.length, 0, "No external resource request");
      assert.ok(!(await page.locator("body").innerText()).includes("Unhandled Runtime Error"));
      return { labelled_keyboard_controls: true, page_errors: pageErrors, external_requests: externalRequests, synthetic_only: true };
    });
  } finally {
    const report = { synthetic: true, origin, browserPlugin: "not available; installed Chrome via Playwright", authentication: "ticket session route with ordinary cookies", viewports: ["1440x1100", "390x844"], passed: results.filter(row => row.status === "PASS").length, failed: results.filter(row => row.status === "FAIL").length, results, screenshots, pageErrors, consoleErrors, failedResponses, externalRequests, limitations: ["All products, inventory, measurements and shopping tasks are fictional.", "No live Shopify editing, customer traffic, real cart/order, model calls or commercial outcome measurement.", "Fault injection changes only disposable local storefront fixture records."] };
    writeFileSync(join(output, "browser-results.json"), JSON.stringify(report, null, 2) + "\n");
    await browser.close();
    console.log(JSON.stringify({ passed: report.passed, failed: report.failed, output, screenshots }));
    process.exitCode = report.failed ? 1 : 0;
  }
}
void main().catch(error => { console.error(error instanceof Error ? safeError(error.message) : "Storefront browser acceptance failed"); process.exitCode = 1; });
