/** Browser acceptance for a production build on loopback. No real accounts or writes. */
const { chromium, devices, expect } = require("@playwright/test");
const assert = require("node:assert/strict");
const { mkdirSync } = require("node:fs");
const { once } = require("node:events");
const { createServer, request } = require("node:http");
const path = require("node:path");

const base = process.env.PWA_TEST_URL || "http://127.0.0.1:3239";
const output = process.env.PWA_TEST_OUTPUT || "/private/tmp/threadflo-pwa-evidence";
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
mkdirSync(output, { recursive: true });

const staticPaths = [
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/offline.html",
];

const gateCookie = "threadflo-pwa-test-access";
const gateValue = "authorized-fixture";

async function startProtectedOrigin() {
  const upstream = new URL(base);
  const gateway = createServer((incoming, outgoing) => {
    const target = new URL(incoming.url, upstream);
    if (target.origin !== upstream.origin || target.pathname === "/__pwa_sign_in") {
      outgoing.writeHead(401, { "Content-Type": "text/html" }).end("Sign-in required");
      return;
    }
    const cookies = incoming.headers.cookie?.split(";").map(cookie => cookie.trim()) ?? [];
    if (!cookies.includes(`${gateCookie}=${gateValue}`)) {
      outgoing.writeHead(302, { Location: "/__pwa_sign_in", "Cache-Control": "no-store" }).end();
      return;
    }
    const proxy = request(target, { method: incoming.method, headers: incoming.headers }, response => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    proxy.on("error", () => outgoing.writeHead(502).end("Loopback origin unavailable"));
    incoming.pipe(proxy);
  });
  gateway.listen(0, "127.0.0.1");
  await once(gateway, "listening");
  return { gateway, origin: `http://127.0.0.1:${gateway.address().port}` };
}

async function checkWorkerAndUpdates(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    for (const route of ["/login", "/pwa/manifest.webmanifest", "/pwa/release", "/sw.js", ...staticPaths]) {
      const anonymous = await fetch(base + route, { redirect: "manual" });
      assert.equal(anonymous.status, 302, route);
      assert.equal(anonymous.headers.get("location"), "/__pwa_sign_in", route);
    }
    await context.addCookies([{ name: gateCookie, value: gateValue, url: base, httpOnly: true }]);
    const first = await context.newPage();
    const errors = [];
    first.on("pageerror", error => errors.push(error.message));
    await first.goto(base + "/offline.html");
    await first.evaluate(async () => {
      await caches.open("satvaseekr-static-v1");
      await caches.open("other-app-static");
      localStorage.setItem("threadflo:cache:v1:previous-screen", "fixture");
    });
    const releasePoll = first.waitForResponse(response =>
      new URL(response.url()).pathname === "/pwa/release" && response.request().resourceType() === "fetch");
    await first.goto(base + "/login");
    await expect(first.getByRole("heading", { name: "Log in", exact: true })).toBeVisible();
    const currentRelease = await releasePoll;
    assert.equal(currentRelease.status(), 200);
    assert.match(currentRelease.headers()["content-type"], /^application\/json/);
    assert.ok((await currentRelease.json()).releaseId);
    await expect.poll(() => first.evaluate(async () =>
      (await navigator.serviceWorker.getRegistration())?.active?.state
    ), { timeout: 20_000 }).toBe("activated");
    await first.reload();
    await expect.poll(() => first.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(base + "/sw.js");
    const session = await context.newCDPSession(first);
    const browserManifest = await session.send("Page.getAppManifest");
    assert.ok(browserManifest.data, "Chromium must fetch the manifest through the cookie gate");
    const manifest = JSON.parse(browserManifest.data);
    await expect(first.locator('head meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", manifest.name);
    const { installabilityErrors } = await session.send("Page.getInstallabilityErrors");
    assert.deepEqual(installabilityErrors.filter(error => error.errorId !== "in-incognito"), []);
    assert.equal(manifest.id, "/");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.scope, "/");
    assert.equal(manifest.display, "standalone");
    assert.ok(manifest.icons.some(icon => icon.sizes === "512x512" && icon.purpose === "maskable"));
    const cacheEntries = () => first.evaluate(async () => {
      const cache = await caches.open("threadflo-pwa-static-v3");
      return (await cache.keys()).map(request => new URL(request.url).pathname).sort();
    });
    assert.deepEqual(await cacheEntries(), staticPaths);
    assert.deepEqual((await first.evaluate(() => caches.keys())).sort(), ["other-app-static", "threadflo-pwa-static-v3"]);
    assert.equal(await first.evaluate(() => localStorage.getItem("threadflo:cache:v1:previous-screen")), null);

    for (const route of ["/api/workspace/bootstrap", "/api/auth/me", "/sales", "/internal/research"]) {
      const response = await context.request.get(base + route, { maxRedirects: 0 });
      assert.match(response.headers()["cache-control"] || "", /no-store/, route);
      assert.ok(response.status() >= 300, route);
    }
    const pdfOrImage = "/api/capture/assets/test-fixture?view=thumbnail";
    await first.evaluate(async (img) => {
      await Promise.all([
        fetch("/pwa/release"), fetch(img), fetch("/sales?_rsc=fixture", { headers: { RSC: "1" } }),
        fetch("/icons/icon-192.png?signature=fixture"),
      ]);
    }, pdfOrImage);
    assert.deepEqual(await cacheEntries(), staticPaths);

    await context.setOffline(true);
    await first.goto(base + "/sales?offline-fixture");
    await expect(first.getByRole("heading", { name: "threadflo needs internet." })).toBeVisible();
    await first.screenshot({ path: path.join(output, "offline-desktop.png") });

    // Offline notes: saved on the device, scoped to the last signed-in business, nothing posted.
    await first.evaluate(() => localStorage.setItem("threadflo:offline-business", "fixture-business-a"));
    await first.reload();
    await first.getByRole("button", { name: "Save note" }).click();
    await expect(first.getByText("Add the item or a note before saving.")).toBeVisible();
    await first.getByLabel("What happened").selectOption("sale");
    await first.getByLabel("Item").fill("Fixture kurta, size M");
    await first.getByLabel("Quantity").fill("2");
    await first.getByLabel("Amount (₹)").fill("1800");
    await first.getByLabel("Customer or supplier").fill("Walk-in");
    await first.getByRole("button", { name: "Save note" }).click();
    await expect(first.getByText("Saved on this device.", { exact: false })).toBeVisible();
    await first.reload();
    await expect(first.getByText("Sold: Fixture kurta, size M")).toBeVisible();
    const storedNotes = await first.evaluate(() => JSON.parse(localStorage.getItem("threadflo:offline-notes:v1") || "[]"));
    assert.equal(storedNotes.length, 1);
    assert.equal(storedNotes[0].business, "fixture-business-a");
    assert.equal(storedNotes[0].kind, "sale");
    assert.equal(storedNotes[0].quantity, "2");
    await first.screenshot({ path: path.join(output, "offline-notes-desktop.png") });
    await first.evaluate(() => localStorage.setItem("threadflo:offline-business", "fixture-business-b"));
    await first.reload();
    await expect(first.getByText("Sold: Fixture kurta, size M")).toHaveCount(0);
    await expect(first.getByText("No offline notes yet.")).toBeVisible();
    await first.evaluate(() => { localStorage.removeItem("threadflo:offline-notes:v1"); localStorage.removeItem("threadflo:offline-business"); });
    assert.deepEqual(await cacheEntries(), staticPaths);

    await context.setOffline(false);
    await first.getByRole("button", { name: "Try again" }).click();
    await expect(first).toHaveURL(/\/login\?/);

    await first.goto(base + "/login");
    const second = await context.newPage();
    await second.goto(base + "/login");
    const version = await (await context.request.get(base + "/pwa/release")).json();
    assert.ok(version.releaseId);
    await expect(first.getByText("New version available")).toHaveCount(0);
    await expect(second.getByText("New version available")).toHaveCount(0);
    await first.getByLabel("Email").fill("unfinished@example.invalid");

    let unavailable = false;
    await context.route("**/pwa/release", route => unavailable
      ? route.fulfill({ status: 503, body: "Test release endpoint unavailable" })
      : route.fulfill({ json: { releaseId: "fixture-new-release" } }));
    for (const page of [first, second]) {
      await page.bringToFront();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.getByText("New version available")).toBeVisible();
    }
    await expect(first.getByText("Finish or resolve your current work", { exact: false })).toBeVisible();
    await expect(first.getByRole("button", { name: "Refresh", exact: true })).toHaveCount(0);
    unavailable = true;
    await second.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(second.getByText("Could not check the release", { exact: false })).toBeVisible();
    await second.screenshot({ path: path.join(output, "failed-update-desktop.png") });
    unavailable = false;
    await Promise.all([
      second.waitForNavigation(),
      second.getByRole("button", { name: "Refresh", exact: true }).click(),
    ]);
    await expect(first.getByLabel("Email")).toHaveValue("unfinished@example.invalid");
    assert.deepEqual(errors, []);
    await context.unroute("**/pwa/release");
    await second.evaluate(() => window.dispatchEvent(new ErrorEvent("error", {
      error: Object.assign(new Error("fixture old chunk"), { name: "ChunkLoadError" }),
    })));
    await expect(second.getByText("Part of threadflo could not load")).toBeVisible();
  } finally {
    await context.close();
  }
}

async function checkMobileInstall(browser) {
  const context = await browser.newContext({ ...devices["iPhone 13"], defaultBrowserType: undefined });
  try {
    const page = await context.newPage();
    await page.goto(base + "/login");
    await expect(page.getByRole("heading", { name: "Log in", exact: true })).toBeVisible();
    await expect(page.getByText("Add to Home Screen", { exact: false })).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const installPanel = await page.getByRole("complementary", { name: "Install threadflo" }).boundingBox();
    const submitButton = await page.getByRole("button", { name: "Log in", exact: true }).boundingBox();
    assert.ok(installPanel.y + installPanel.height <= submitButton.y, "installation guidance must clear login");
    await page.screenshot({ path: path.join(output, "iphone-viewport-install.png") });
    await page.getByRole("button", { name: "Dismiss install prompt" }).click();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Log in", exact: true })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Install threadflo" })).toHaveCount(0);
  } finally {
    await context.close();
  }

  const android = await browser.newContext({ ...devices["Pixel 7"] });
  try {
    const page = await android.newPage();
    await page.goto(base + "/login");
    await expect(page.getByRole("heading", { name: "Log in", exact: true })).toBeVisible();
    // Chromium's real install surface requires a supported device or browser profile.
    await page.evaluate(() => {
      const event = new Event("beforeinstallprompt", { cancelable: true });
      event.prompt = async () => { document.body.dataset.installPromptInvoked = "true"; };
      event.userChoice = Promise.resolve({ outcome: "accepted" });
      window.dispatchEvent(event);
    });
    await page.getByRole("button", { name: "Install app" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-install-prompt-invoked", "true");
    await expect(page.getByRole("button", { name: "Install app" })).toHaveCount(0);
  } finally {
    await android.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const { gateway, origin } = await startProtectedOrigin();
    try {
      await checkWorkerAndUpdates(browser, origin);
    } finally {
      await new Promise(resolve => gateway.close(resolve));
    }
    await checkMobileInstall(browser);
    console.log("PASS protected Chromium manifest, worker, storage, offline recovery, tab-local refresh and mobile install UI.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
