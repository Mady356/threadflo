// The browser renders the actual Threadflo pages. Only the API and identity data are simulated.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium, expect } = require("@playwright/test");
const fixture = require("./fixtures/design-fidelity.cjs");

const base = new URL(process.env.SCANNER_TEST_BASE || process.env.FINAL_TEST_BASE || "http://127.0.0.1:3198");
assert(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname), "Loopback server required");
const output = process.env.SCANNER_TEST_OUT || "/private/tmp/threadflo-scanner-lookup";
const product = {
  kind: "product", id: fixture.products[0].id, productId: fixture.products[0].id,
  code: "FIC-A-01", itemCode: "FIC-A-01", name: "Fictional saree A",
  status: "Available", location: fixture.locations[0].name,
};
const lot = { ...product, kind: "lot", id: fixture.id(301), code: "FICBARA0001" };
const piece = { ...product, kind: "piece", id: fixture.id(302), code: "SER-FIXTURE-001" };
const nextPiece = { ...piece, id: fixture.id(303), code: "SER-FIXTURE-002" };
const otherScope = { ...product, code: "OTHER-ORG-05", name: "Private item in another organization" };
const jobRefs = fixture.jobs.map(({ id, reference, status }) => ({ id, reference, status }));

function signal() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return { promise, release };
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, reducedMotion: "reduce", serviceWorkers: "block",
  });
  const page = await context.newPage();
  const errors = [], mutations = [], lookups = [], unrelated = [], screenshots = [];
  let failOnce = true, pieceStatus = "At workshop";
  let delayed;
  const bootstrapReady = signal();
  try {
    await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: base.origin }]);
    await context.addInitScript(store => {
      localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({
        id: "u-owner", email: "fixture@example.invalid", name: "Fixture owner",
        businessId: store.businessGroup.id, role: "owner", source: "development",
      }));
      localStorage.setItem("satvaseekr_os_local_data_v1", JSON.stringify(store));
    }, fixture.initialStore);
    page.setDefaultTimeout(20_000);
    page.setDefaultNavigationTimeout(90_000);
    page.on("pageerror", error => errors.push(error.message));
    await context.route("**/api/**", async route => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      if (request.method() !== "GET") {
        mutations.push({ method: request.method(), pathname });
        return route.fulfill({ status: 405, json: { error: "Lookup is read only" } });
      }
      if (pathname === "/api/workspace/bootstrap") {
        await bootstrapReady.promise;
        return route.fulfill({ json: {
        user: { id: "u-owner", role: "owner" }, business: fixture.initialStore.businessGroup,
        entities: fixture.initialStore.companyEntities, locations: fixture.locations, activeEntityId: fixture.entity,
        } });
      }
      if (pathname === "/api/production/home") return route.fulfill({ json: fixture.production });
      if (pathname.startsWith("/api/production/jobs/")) {
        const job = fixture.jobs.find(row => row.id === pathname.split("/").at(-1));
        return route.fulfill(job ? { json: { ...fixture.production, job } } : { status: 404, json: {} });
      }
      if (pathname !== "/api/scanner/resolve") {
        unrelated.push(pathname);
        return route.fulfill({ json: {} });
      }
      const query = Object.fromEntries(searchParams);
      lookups.push(query);
      if (query.entity !== fixture.entity || !["production", "find"].includes(query.workflow)) {
        return route.fulfill({ status: 403, json: { error: "Scope unavailable" } });
      }
      const key = (query.code || "").toUpperCase();
      if (key === "SLOW-LABEL") {
        const pending = delayed;
        assert(pending, "Unexpected deferred lookup");
        pending.started = true;
        await pending.resume.promise;
        try {
          await route.fulfill({ json: { kind: "match", record: { ...product, name: "Superseded result" } } });
        } catch (error) {
          if (!/closed|abort|intercept|invalid/i.test(error.message)) throw error;
        } finally { pending.finished = true; }
        return;
      }
      if (key === "SHARED-CODE") return route.fulfill({ json: { kind: "ambiguous" } });
      if (key === "FIC-A-O1") return route.fulfill({ json: { kind: "suggestion", name: product.name, code: product.code } });
      if (key === "RETRY-CODE" && failOnce) {
        failOnce = false;
        return route.fulfill({ status: 503, json: { error: "Lookup temporarily unavailable" } });
      }
      const job = fixture.jobs.find(row => row.reference.toUpperCase() === key);
      if (job) return route.fulfill({ json: { kind: "match", record: {
        kind: "job", id: job.id, code: job.reference, name: job.reference, status: job.status,
        itemCode: "", productId: "", location: fixture.locations[0].name,
      } } });
      const records = [product, lot, { ...piece, status: pieceStatus }, nextPiece];
      const record = key === "RETRY-CODE" ? product : records.find(row => row.code === key);
      return route.fulfill({ json: record ? { kind: "match", record,
        ...(query.related==="1" ? {jobs:record.id===piece.id?jobRefs:[]} : {}),
      } : { kind: "unknown" } });
    });

    const field = page.getByRole("textbox", { name: "Label or item code", exact: true });
    const find = page.getByRole("button", { name: "Find", exact: true });
    const use = page.getByRole("button", { name: "Use code", exact: true });
    const again = page.getByRole("button", { name: "Scan again", exact: true });
    const details = page.getByRole("heading", { name: "Item details", exact: true });
    const back = page.getByRole("button", { name: "Back to scanner", exact: true });
    const title = name => page.getByRole("heading", { name, exact: true });
    const submit = async value => { await field.fill(value); await find.click(); };
    const checkItem = async record => {
      await expect(details).toBeVisible();
      const body = page.locator(".scan-record");
      await expect(body.getByRole("heading", { name: record.name, exact: true })).toBeVisible();
      await expect(body).toContainText(record.code);
      assert.equal(new URL(page.url()).pathname, "/scan/item/" + record.id);
    };
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
      await page.screenshot({ path: path.join(output, name + ".png"), animations: "disabled" });
      screenshots.push(name);
    };
    const enterProduction = async (records = false) => {
      const params = new URLSearchParams({ entity: fixture.entity });
      if (records) { params.set("records", "1"); params.set("recordType", "jobs"); }
      await page.goto(base.origin + "/production?" + params);
      const entry = records ? "Scan recorded issues and receipts" : "Scan job slip";
      await page.getByRole("button", { name: entry, exact: true }).click({ timeout: 60_000 });
      await expect(title("Scan for Production")).toBeVisible();
      await expect(field).toBeVisible();
    };

    await page.goto(base.origin + "/scan");
    await expect(title("Find product or item")).toBeVisible({ timeout: 60_000 });
    await field.fill(lot.code);
    await expect(find).toBeDisabled();
    await field.press("Enter");
    assert.equal(lookups.length, 0);
    bootstrapReady.release();
    await expect(find).toBeEnabled();
    await expect(field).toHaveValue(lot.code);
    await field.fill("");
    await field.blur();
    for (const width of [375, 390, 1440]) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : width === 390 ? 844 : 1000 });
      await expect(field).toBeInViewport();
      await expect(find).toBeInViewport();
      await capture("find-entry-" + width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    for (const code of ["fic-a-01", "FIC-A-01"]) {
      await submit(code);
      await checkItem(product);
      await back.click();
      await expect(field).toHaveValue(code);
    }

    await submit("FIC-A-O1");
    await expect(use).toBeVisible();
    await expect(field).toHaveValue("FIC-A-O1");
    await expect(page.locator("body")).toContainText(product.name);
    await expect(page.locator("body")).toContainText(product.code);
    await expect(details).toHaveCount(0);
    await expect(again).toBeVisible();
    await capture("explicit-suggestion-390");
    const priorRequests = lookups.length;
    await use.click();
    await checkItem(product);
    const confirmedRequests = lookups.slice(priorRequests);
    assert(confirmedRequests.length > 0, "Use code must re-resolve the suggestion");
    assert(confirmedRequests.every(request => request.code.toUpperCase() === product.code));
    await back.click();
    await submit(lot.code);
    await checkItem(lot);
    await expect(page.locator("body")).toContainText(product.itemCode);
    await capture("general-stock-lot-390");
    await back.click();

    await submit(otherScope.code);
    await expect(page.getByText(/code not found/i).first()).toBeVisible();
    await expect(field).toHaveValue(otherScope.code);
    await expect(use).toHaveCount(0);
    await expect(page.getByText(otherScope.name)).toHaveCount(0);
    await capture("unknown-code-390");
    // "Scan again" clears the result for a fresh start; the last code and its result stay on the screen.
    await again.click();
    await expect(title("Code not found")).toHaveCount(0);
    await expect(again).toHaveCount(0);
    await expect(field).toHaveValue("");
    await expect(page.locator(".label-last")).toContainText("Code not found");
    await expect(page.locator(".label-last")).toContainText(otherScope.code);
    await expect(page.getByText("Camera paused", { exact: true })).toHaveCount(0);
    await capture("scan-again-390");
    // Typed, then Enter, so the cursor is still in the field: the first press counts, wherever it lands on the button.
    for (const [name, button] of [["FIC-A-O1", again], [otherScope.code, again], ["FIC-A-O1", use]]) {
      await field.fill(name);
      await field.press("Enter");
      await button.click({ position: { x: 40, y: 6 } });
      await expect(button).toHaveCount(0);
    }
    await checkItem(product);
    await back.click();
    await submit("Shared-code");
    await expect(page.getByText(/several records match/i).first()).toBeVisible();
    await expect(field).toHaveValue("Shared-code");
    await expect(use).toHaveCount(0);
    await expect(details).toHaveCount(0);
    await expect(again).toBeVisible();
    await capture("ambiguous-label-390");
    await submit("RETRY-CODE");
    await expect(page.getByText(/could(n.t| not) check|unable to check/i).first()).toBeVisible();
    await expect(page.getByText(/code not found/i)).toHaveCount(0);
    await expect(field).toHaveValue("RETRY-CODE");
    await expect(again).toHaveCount(0); // The code was not checked, so "Try again" is the way on.
    await capture("lookup-failure-390");
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await checkItem(product);

    await enterProduction();
    await submit(lot.code);
    await checkItem(lot);
    await expect(page.locator("body")).toContainText(/no linked production work/i);
    await capture("production-unlinked-lot-390");
    await back.click();
    await expect(title("Scan for Production")).toBeVisible();
    await expect(field).toHaveValue(lot.code);

    await submit(piece.code);
    await checkItem(piece);
    for (const job of jobRefs) await expect(page.getByRole("link", { name: new RegExp(job.reference) })).toBeVisible();
    await capture("production-piece-linked-jobs-390");
    await page.getByRole("link", { name: new RegExp(jobRefs[1].reference) }).click();
    await expect(page).toHaveURL(new RegExp(jobRefs[1].id));
    await expect(page.getByRole("heading", { name: jobRefs[1].reference, exact: true })).toBeVisible();
    await page.goBack();
    await checkItem(piece);
    await back.click();
    await expect(field).toHaveValue(piece.code);

    await enterProduction(true);
    pieceStatus = "Returned from workshop";
    await submit(piece.code);
    await checkItem(piece);
    await expect(page.locator("body")).toContainText(pieceStatus);
    await back.click();
    await submit(nextPiece.code);
    await checkItem(nextPiece);
    await back.click();
    await submit(jobRefs[0].reference);
    await expect(page).toHaveURL(new RegExp(jobRefs[0].id));
    await expect(page.getByRole("heading", { name: jobRefs[0].reference, exact: true })).toBeVisible();
    await page.goBack();
    await expect(title("Scan for Production")).toBeVisible();
    await expect(field).toHaveValue(jobRefs[0].reference);
    assert.equal(new URL(page.url()).searchParams.get("recordType"), "jobs");

    const startSlowLookup = async () => {
      delayed = { started: false, resume: signal(), finished: false };
      await submit("SLOW-LABEL");
      await expect.poll(() => delayed.started, { timeout: 15_000 }).toBe(true);
    };
    const deliverSlowResponse = async () => {
      delayed.resume.release();
      await expect.poll(() => delayed.finished, { timeout: 15_000 }).toBe(true);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(page.getByText("Superseded result")).toHaveCount(0);
    };
    await enterProduction();
    await startSlowLookup();
    await submit(nextPiece.code);
    await checkItem(nextPiece);
    await deliverSlowResponse();
    await checkItem(nextPiece);
    await back.click();
    await startSlowLookup();
    await page.getByRole("button", { name: "Close scanner", exact: true }).click();
    await expect(field).toHaveCount(0);
    await deliverSlowResponse();
    await expect(details).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Jobs", exact: true })).toBeVisible();

    assert(lookups.some(q => q.workflow === "find" && q.code.toUpperCase() === lot.code));
    assert(lookups.some(q => q.workflow === "production" && q.code.toUpperCase() === jobRefs[0].reference));
    assert(lookups.every(q => q.entity === fixture.entity));
    assert.deepEqual(mutations, [], "Lookup must never mutate stock, jobs or the cart");
    assert.deepEqual(errors, []);
    await fs.writeFile(path.join(output, "lookup-results.json"), JSON.stringify({
      result: "PASS", fixture: "intercepted loopback APIs", lookups, screenshots,
      mutations, unrelatedApiReads: [...new Set(unrelated)].sort(),
    }, null, 2));
    console.log("PASS general and Production scanner workflows; evidence in " + output);
  } catch (error) {
    await fs.writeFile(path.join(output, "lookup-failure.txt"), (await page.locator("body").innerText().catch(() => "")) + "\n\n" + error.stack);
    await page.screenshot({ path: path.join(output, "lookup-last-page.png") }).catch(() => {});
    throw error;
  } finally {
    bootstrapReady.release();
    delayed?.resume.release();
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
