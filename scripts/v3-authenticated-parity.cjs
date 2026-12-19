/** Render actual routes with the owner provisioned by integration/real-auth-acceptance.cjs.
 * Usage: node scripts/v3-authenticated-parity.cjs <localhost-app-url> <identities.json> <output>
 * No intercepted data, fake session, writes, or visual verdicts. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { chromium, expect } = require("@playwright/test");

const [base, identities, output] = process.argv.slice(2);
assert(["http://127.0.0.1:3218", "http://127.0.0.1:3224"].includes(new URL(base).origin));
const owner = JSON.parse(fs.readFileSync(identities)).ownerA;
assert.match(owner.email, /@combined\.threadflo\.test$/);
fs.mkdirSync(output, { recursive: true });

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.setDefaultNavigationTimeout(120000);
  const results = [];
  let errors = [];
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if ([base, "http://127.0.0.1:55721"].includes(url.origin) || ["data:", "blob:"].includes(url.protocol)) return route.continue();
    return route.abort("blockedbyclient");
  });
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => {
    if (r.status() >= 400) errors.push(r.status() + " " + new URL(r.url()).pathname);
  });
  const role = (type, name) => page.getByRole(type, { name, exact: true });
  const button = name => role("button", name);
  async function capture(node, route, identity, action) {
    if (process.env.V3_PARITY_MODULE === "Production" && !/^294[01]:/.test(node)) return;
    errors = [];
    const record = { node, route, source: "Local Supabase owner password session" };
    try {
      if (route) await page.goto(base + route, { waitUntil: "domcontentloaded" });
      if (action) await action();
      await expect(identity).toBeVisible({ timeout: 45000 });
      // The job editor polls draft recovery. Wait for its visible controls and assets.
      await expect(page.getByRole("progressbar").filter({ visible: true })).toHaveCount(0, { timeout: 30000 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].filter(image => image.currentSrc).map(image => image.decode().catch(() => undefined)));
      });
      await expect(identity).toBeVisible();
      record.url = new URL(page.url()).pathname + new URL(page.url()).search;
      record.headings = await page.getByRole("heading").allTextContents();
      record.alerts = (await page.getByRole("alert").allTextContents()).filter(Boolean);
      record.overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      const png = await page.screenshot({ animations: "disabled" });
      record.file = node.replace(":", "-") + ".png";
      fs.writeFileSync(path.join(output, record.file), png);
      record.sha256 = createHash("sha256").update(png).digest("hex");
      record.assertion = "Expected visible state reached";
    } catch (error) {
      record.assertion = "State not reached";
      record.observedText = (await page.locator("body").innerText({timeout:5000}).catch(() => "")).slice(0, 450);
      record.error = error.message.split("\n").slice(0, 5).join("\n");
    }
    record.errors = [...new Set(errors)];
    results.push(record);
    fs.writeFileSync(path.join(output, "captures.json"), JSON.stringify(results, null, 2) + "\n");
    console.log(node, record.assertion, record.errors.length);
  }
  try {
    await page.goto(base + "/login", { waitUntil: "networkidle" });
    await page.locator('input[type="email"]').fill(owner.email);
    await page.locator('input[autocomplete="current-password"]').fill(owner.password);
    await page.getByRole("button", { name: /^(Sign in|Log in|Continue)$/ }).click();
    await page.waitForURL(url => url.pathname !== "/login", { timeout: 120000 });
    const boot = await context.request.get(base + "/api/workspace/bootstrap");
    assert.equal(boot.status(), 200);
    assert.equal((await boot.json()).user.id, owner.id);
    const title = name => role("heading", name).first();
    await capture("2931:22227", "/purchase", title("Purchase"));
    await capture("2940:22547", "/production", page.getByText("Ramesh · Embroidery", { exact: true }));
    await capture("2940:23104", null, page.getByRole("checkbox").first(), () => button("Job Receive").click());
    await capture("2941:27073", null, page.getByRole("checkbox", { checked: true }).first(), () => page.getByRole("checkbox").first().click());
    await capture("2940:23180", null, page.getByRole("checkbox", { checked: true }).nth(1), () => page.getByRole("checkbox", { checked: false }).first().click());
    await capture("2940:22772", "/production", title("Job Issue"), () => button("New Job Issue").click());
    await capture("2940:22823", null, role("dialog", "Select karigar"), () => page.getByRole("button", {name:/Karigar Search name or phone/}).click());
    await capture("2940:22624", "/production", button("New Production Order"), () => role("tab", "Production Orders").click());
    await capture("2940:24003", null, role("dialog", "New Production Order"), () => button("New Production Order").click());
    await capture("2941:26607", null, role("dialog", "Select Sales Orders"), () => page.getByRole("button", {name:/From Sales Orders/}).click());
    await capture("2940:22698", "/production", button("New Transfer"), () => role("tab", "Transfers").click());
    await capture("2941:24015", null, role("dialog", "New Transfer"), () => button("New Transfer").click());
    await capture("2941:26924", null, role("dialog", "Add transfer item"), () => page.getByRole("button", {name:/Add item/}).click());
    await capture("2956:26634", "/sales", page.getByRole("textbox", { name: "Search sales inventory" }));
    const search = page.getByRole("textbox", { name: "Search sales inventory" });
    await capture("2956:27081", null, title("No matching products"), () => search.fill("unmatched-v3-fixture"));
    await capture("2965:33119", "/more", role("link", "Settings"));
    await capture("2965:33292", null, page.locator('button[aria-expanded="true"]').filter({ hasText: "Connections" }), () => button("Connections").click());
    await capture("2965:33476", "/more/purchases", title("Purchase records"));
    await capture("2965:33714", "/sales/history?issued=1", title("Recent invoices"));
    await capture("2965:33764", null, title("Outstanding invoices"), () => button("Outstanding").click());
    await capture("2965:33805", null, title("Paid invoices"), () => button("Paid").click());
    for (const [node, route, heading] of [
      ["2965:34130","/more/products","Items"], ["2965:34548","/more/customers","Customers"],
      ["2965:34681","/more/staff","Employees"], ["2965:34797","/more/karigars","Job workers"],
      ["2965:34986","/more/suppliers","Suppliers"], ["2965:38419","/more/locations","Godowns"],
      ["2965:38481","/more/stock-movements","Stock movements"], ["2965:38559","/more/settings","Settings"],
      ["2965:38567","/more/settings/business","Business details"], ["2965:38886","/more/naming-logic","Codes & names"],
    ]) await capture(node, route, title(heading));
  } finally {
    await browser.close();
  }
  if (results.some(r => !r.file || r.errors.length)) process.exitCode = 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
