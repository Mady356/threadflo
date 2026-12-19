/** Run against an isolated production build with pre-authorized local synthetic owners. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium, expect } = require("@playwright/test");

const base = process.env.PWA_CONNECTED_TEST_URL || "http://127.0.0.1:3243";
const source = process.env.PWA_FIXTURE_AUTH_ORIGIN || "http://127.0.0.1:55721";
for (const url of [base, source]) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/, "Loopback origins required");
}
assert.ok(process.env.PWA_FIXTURE_IDENTITIES, "Provide an authorized local synthetic identity file.");
const { ownerA, ownerB } = JSON.parse(readFileSync(process.env.PWA_FIXTURE_IDENTITIES));
for (const owner of [ownerA, ownerB]) {
  assert.ok(owner.id && owner.password && owner.email.endsWith("@combined.threadflo.test"));
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const notes = [];
  let step = "prepare";
  const run = async (name, action) => { step = name; await action(); notes.push(name); };
  const authCookies = async () => (await context.cookies(base)).filter(cookie => /^sb-127-auth-token(?:\.\d+)?$/.test(cookie.name));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if ([base, source].includes(url.origin) || ["data:", "blob:"].includes(url.protocol)) return route.continue();
    return route.abort("blockedbyclient");
  });
  const first = await context.newPage();
  first.setDefaultTimeout(30_000);
  const login = async (page, user) => {
    await page.goto(base + "/login?next=%2Fmore%2Fsettings");
    await page.locator('input[type="email"]').fill(user.email);
    await page.locator('input[autocomplete="current-password"]').fill(user.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible({ timeout: 45_000 });
    const me = await context.request.get(base + "/api/auth/me");
    assert.equal(me.status(), 200);
    assert.equal((await me.json()).user.id, user.id);
    const scope = await context.request.get(base + "/api/workspace/bootstrap");
    assert.equal(scope.status(), 200);
    const payload = await scope.json();
    assert.equal(payload.user.id, user.id);
    assert.match(scope.headers()["cache-control"], /no-store/);
    return payload;
  };
  try {
    let organizationA;
    await run("owner A login and verified workspace", async () => {
      organizationA = (await login(first, ownerA)).business.id;
      assert.ok((await authCookies()).length > 0);
    });
    await run("persistent browser session, install settings and worker", async () => {
      await first.getByRole("link", { name: "Install threadflo", exact: false }).click();
      await expect(first.getByRole("heading", { name: "Install threadflo" })).toBeVisible();
      await first.reload();
      await expect(first.getByRole("heading", { name: "Install threadflo" })).toBeVisible();
      await expect.poll(() => first.evaluate(() => navigator.serviceWorker.controller?.state), { timeout: 15_000 }).toBe("activated");
    });
    await run("authenticated RSC/bootstrap stay outside cache storage", async () => {
      const output = await first.evaluate(async () => {
        const [bootstrap, rsc] = await Promise.all([
          fetch("/api/workspace/bootstrap", { cache: "no-store" }),
          fetch("/more/settings?_rsc=pwa-fixture", { headers: { RSC: "1" } }),
        ]);
        const cache = await caches.open("threadflo-pwa-static-v2");
        return { bootstrap: bootstrap.ok, rsc: rsc.ok, entries: (await cache.keys()).length,
          storedReads: Object.keys(localStorage).some(key => key.startsWith("threadflo:cache:v1:")) };
      });
      assert.deepEqual(output, { bootstrap: true, rsc: true, entries: 4, storedReads: false });
    });
    const second = await context.newPage();
    await run("explicit logout clears both open tabs", async () => {
      await second.goto(base + "/more/settings/install");
      await expect(second.getByRole("heading", { name: "Install threadflo" })).toBeVisible();
      await first.goto(base + "/more");
      await first.getByRole("button", { name: "Account and administration" }).click();
      await first.getByRole("button", { name: "Log out", exact: true }).click();
      await expect(first.getByRole("heading", { name: "Log in" })).toBeVisible();
      await expect(second.getByRole("heading", { name: "Log in" })).toBeVisible({ timeout: 30_000 });
      assert.equal((await authCookies()).length, 0);
    });
    await run("owner B in the same browser receives a distinct workspace", async () => {
      const workspaceB = await login(first, ownerB);
      assert.notEqual(workspaceB.business.id, organizationA);
      assert.equal(workspaceB.user.id, ownerB.id);
    });
    await run("offline navigation hides protected content and reconnects", async () => {
      await context.setOffline(true);
      await first.goto(base + "/more/settings/install?connected-offline");
      await expect(first.getByRole("heading", { name: "threadflo needs internet." })).toBeVisible();
      await context.setOffline(false);
      await first.getByRole("button", { name: "Try again" }).click();
      await expect(first.getByRole("heading", { name: "Install threadflo" })).toBeVisible();
    });
    await run("missing session on focus closes protected content", async () => {
      await context.clearCookies({ name: /^sb-127-auth-token(?:\.\d+)?$/ });
      await first.bringToFront();
      await first.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(first.getByRole("heading", { name: "Log in" })).toBeVisible({ timeout: 35_000 });
    });
    await run("logout from the open Account sheet also removes the offline browser session", async () => {
      await login(first, ownerB);
      await first.goto(base + "/more");
      await first.getByRole("button", { name: "Account and administration" }).click();
      await context.setOffline(true);
      await first.getByRole("button", { name: "Log out", exact: true }).click();
      await expect.poll(async () => (await authCookies()).length).toBe(0);
      await context.setOffline(false);
      await first.goto(base + "/more/settings/install");
      await expect(first.getByRole("heading", { name: "Log in" })).toBeVisible();
    });
    for (const note of notes) console.log("PASS " + note);
  } catch (error) {
    for (const note of notes) console.log("PASS " + note);
    // No dumped browser forms, auth results, cookie values or page snapshots.
    console.error("FAIL " + step + " (" + error.name + ")");
    process.exitCode = 1;
  } finally { await browser.close(); }
})().catch(error => { console.error("Browser runner failed (" + error.name + ")"); process.exitCode = 1; });
