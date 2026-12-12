import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect as playwrightExpect } from "@playwright/test";

const expect = playwrightExpect.configure({ timeout: 25000 });

const origin = new URL(process.env.THREADFLO_ENGINEERING_ORIGIN ?? "http://127.0.0.1:3770");
const gateway = new URL(process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN ?? "http://127.0.0.1:3771/__fixture/operator");
assert([origin, gateway].every(url => url.protocol === "http:" && url.hostname === "127.0.0.1"));
assert(gateway.pathname === "/__fixture/operator", "Use the disposable synthetic Auth gateway");
const map = origin + "internal/control-room/map";
const catalog = map + "?catalog=1";
const artifacts = process.env.THREADFLO_BROWSER_ARTIFACTS ?? "/private/tmp/threadflo-control-room-v2-browser";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const production = '[data-component="module:production"]';
const checks = [];
const errors = [];
const frames = {};
const button = (page, name) => page.getByRole("button", { name, exact: true });
const link = (page, name) => page.getByRole("link", { name, exact: true });
const heading = (page, name) => page.getByRole("heading", { name, exact: true });
const mapNav = page => page.getByRole("navigation", { name: "Workspace records" });
const panel = page => page.getByRole("complementary", { name: "Component inspector" });
await mkdir(artifacts, { recursive: true });

async function preview(width, height, account = "operator") {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(new URL("/__fixture/" + account, gateway).href);
  return page;
}
async function capture(page, name, figma) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflows");
  await expect(page.locator("nextjs-portal [data-nextjs-dialog-overlay]")).toHaveCount(0);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(artifacts, name + ".png"), animations: "disabled" });
  frames[name] = { figma, viewport: page.viewportSize() };
}
async function openMap(page) {
  await page.goto(catalog);
  await expect(heading(page, "Modules")).toBeVisible();
  await expect(page.locator("[data-component]")).toHaveCount(10);
}
async function inspectProduction(page) {
  await page.locator(production).click();
  const overview = page.locator('[data-atlas-id="module:production"]');
  await expect(heading(overview, "Production")).toBeVisible();
  await expect(link(overview, "Browse linked designs →")).toBeVisible();
  await link(overview, "Open inspector").click();
  await expect(heading(panel(page), "Production")).toBeVisible();
}
const details = page => panel(page).getByText("Evidence and related work", { exact: true });
try {
  const desktop = await preview(1440, 940);
  await openMap(desktop);
  await expect(desktop).toHaveTitle("Living Map | Threadflo");
  await expect(panel(desktop)).toHaveCount(0);
  await expect(desktop.getByRole("region", { name: "Workspace connections" })).toHaveCount(0);
  assert.deepEqual(await desktop.locator("[data-component] strong").allTextContents(), [
    "Purchase", "Inventory", "Production", "Sales", "Masters", "Vision", "Intelligence", "Bridge", "Accounting", "Observability",
  ]);
  assert.deepEqual(await desktop.locator("[data-component]").evaluateAll(cards => {
    const boxes = cards.map(card => card.getBoundingClientRect());
    return [new Set(boxes.map(box => box.left)).size, new Set(boxes.map(box => box.top)).size];
  }), [2, 5]);
  await capture(desktop, "01-map", "70:356");
  await button(desktop, "Search workflows and components").click();
  const search = desktop.getByRole("searchbox", { name: "Search areas and components" });
  await search.fill("no matching area 1234");
  await expect(desktop.getByText("No areas or components match this search.")).toBeVisible();
  await search.fill("post purchase inward");
  await expect(desktop.locator('[data-component="workflow:purchase.inward"]')).toBeVisible();
  await search.clear();
  await expect(desktop.locator("[data-component]")).toHaveCount(10);
  await inspectProduction(desktop);
  for (const section of ["Overarching goal", "Notes", "Output"]) {
    await expect(heading(panel(desktop), section)).toBeVisible();
  }
  await expect(link(panel(desktop), "Start session")).toBeVisible();
  await capture(desktop, "02-production", "70:378");
  await expect(button(desktop, "Browse workflows and components")).toBeHidden();
  await details(desktop).click();
  await expect(panel(desktop).getByText("Scan a piece label")).toBeVisible();
  await expect(panel(desktop).getByText("Open matching product")).toBeVisible();
  await expect(button(panel(desktop), "Barcode scan navigation")).toBeVisible();
  await button(desktop, "Browse workflows and components").click();
  await expect(desktop.getByText("Browse components in this area.")).toBeVisible();
  const child = desktop.getByRole("region", { name: "Component map" }).locator("[data-component]").first();
  const childId = await child.getAttribute("data-component");
  assert(childId && childId !== "module:production");
  await child.click();
  await expect(desktop).toHaveURL(new RegExp("component=" + encodeURIComponent(childId)));
  await desktop.goBack();
  await expect(desktop.getByText("Browse components in this area.")).toBeVisible();
  await desktop.getByRole("button", { name: /All areas$/ }).filter({ visible: true }).click();
  await expect(desktop.locator("[data-component]")).toHaveCount(10);
  checks.push("A · Ten real areas, deeper registry search, empty results, inspector and Back");

  const mobile = await preview(390, 900);
  await openMap(mobile);
  await capture(mobile, "08-mobile-map", "70:424");
  await inspectProduction(mobile);
  await details(mobile).click();
  await expect(mobile.getByRole("region", { name: "Component map" })).toBeHidden();
  assert(await panel(mobile).evaluate(element => Math.abs(element.getBoundingClientRect().width - innerWidth) < 1));
  await expect(mobile.getByText("Open matching product")).toBeVisible();
  await capture(mobile, "09-mobile-production", "70:438");

  await inspectProduction(desktop);
  await details(desktop).click();
  await link(panel(desktop), "Manage component notes").click();
  await expect(heading(desktop, "The reasoning stays with the component.")).toBeVisible();
  await expect(desktop.getByText("No verified decision is recorded for this area.")).toBeVisible();
  const observation = "Synthetic acceptance observation about the Production scan workflow " + crypto.randomUUID().slice(0, 8) + ".";
  await desktop.getByRole("textbox", { name: "Observation", exact: true }).fill(observation);
  await button(desktop, "Save observation").click();
  await expect(desktop.getByText("Note saved.")).toBeVisible();
  await desktop.reload();
  await expect(desktop.getByText(observation, { exact: true })).toBeVisible();
  await capture(desktop, "06-notes", null);
  checks.push("B · Observation saves and survives reload without creating or implying an approved decision");

  await desktop.getByRole("link", { name: /Back to Production$/ }).click();
  await link(desktop, "Start session").click();
  const sessionTitle = "Synthetic Production scan review " + crypto.randomUUID().slice(0, 8);
  await desktop.getByRole("dialog", { name: "Start session" }).getByLabel("Session goal").fill(sessionTitle);
  await button(desktop, "Save session").click();
  await expect(heading(desktop, sessionTitle)).toBeVisible();
  const sessionUrl = desktop.url();
  const sessionId = new URL(sessionUrl).searchParams.get("session");
  assert.match(sessionId, /^[a-f0-9-]{36}$/);
  const readSession = () => desktop.request.get(origin + "api/internal/living-map/sessions?session=" + sessionId).then(res => res.json());
  const initial = await readSession();
  assert.deepEqual(initial.session.pinned.components, ["module:production"]);
  assert.equal(initial.session.budget.modelCalls, 0);
  await desktop.getByText("Session history and settings", { exact: true }).click();
  await button(desktop, "Pause").click();
  await expect(button(desktop, "Resume")).toBeVisible();
  await desktop.getByRole("link", { name: /Back to Production$/ }).click();
  await desktop.getByText("Resume a session", { exact: true }).click();
  await link(desktop, sessionTitle).click();
  await button(desktop, "Resume").click();
  await expect(button(desktop, "Edit session")).toBeVisible();
  const resumed = await readSession();
  assert.deepEqual(resumed.session.pinned, initial.session.pinned);
  await capture(desktop, "03-session", "58:195");
  checks.push("C · Save, pause, reopen and resume the same persisted scope and pinned context");

  await link(mapNav(desktop), "Improvements").click();
  await expect(heading(desktop, "Needs you")).toBeVisible();
  await expect(heading(desktop, "In progress")).toBeVisible();
  await expect(heading(desktop, "Suggested")).toBeVisible();
  await expect(desktop.getByRole("button", { name: new RegExp(sessionTitle) })).toBeVisible();
  await capture(desktop, "04-improvements", "58:270");
  await button(desktop, "My sessions").click();
  await desktop.getByRole("button", { name: new RegExp(sessionTitle) }).click();
  await expect(desktop.getByRole("complementary", { name: "Selected improvement" }).getByText("Next step")).toBeVisible();
  await link(desktop, "Open session").click();
  await expect(heading(desktop, sessionTitle)).toBeVisible();
  checks.push("D · Real session appears in the queue and opens from its contextual next step");

  await link(mapNav(desktop), "History").click();
  await expect(heading(desktop, "What changed and why")).toBeVisible();
  await button(desktop, "All activity").click();
  await desktop.getByRole("button", { name: /Internal Living Map and Control Room/ }).click();
  const detail = desktop.getByRole("complementary", { name: "Recorded result" });
  await expect(detail.getByText("Recorded revision")).toBeVisible();
  await expect(detail.getByRole("link", { name: "View Brain record" })).toHaveAttribute("href", /#heading=/);
  const recordedURL = desktop.url();
  await desktop.reload();
  await expect(detail.getByText("Recorded revision")).toBeVisible();
  assert.equal(desktop.url(), recordedURL);
  await capture(desktop, "05-history", "58:338");
  await button(desktop, "Compare revisions").click();
  await expect(detail.getByText("Recorded release check", { exact: true })).toBeVisible();
  checks.push("E · Selected historical record survives refresh and links to its original source and revision");

  await desktop.getByRole("link", { name: /Workspace connections/ }).filter({ visible: true }).click();
  const connections = desktop.getByRole("region", { name: "Workspace connections" });
  await expect(connections.locator("details")).toHaveCount(5);
  await expect(connections.getByText("Fixture only", { exact: true })).toBeVisible();
  await expect(connections.getByText("Check required", { exact: true })).toBeVisible();
  await capture(desktop, "07-connections", "59:161");
  await connections.getByText("Brain", { exact: true }).click();
  await expect(connections.getByText("This workspace uses a test authority.")).toBeVisible();
  await connections.getByText("Codex", { exact: true }).click();
  await expect(button(connections, "Check Codex account")).toBeVisible();
  await link(desktop.getByRole("navigation", { name: "Map directories" }), "Modules").click();
  await expect(desktop.locator("[data-component]")).toHaveCount(10);
  checks.push("F · Readiness is separate, reports real fixture state and discloses setup per connection");

  const denied = await preview(1440, 940, "denied");
  for (const url of [map, catalog]) {
    await denied.goto(url);
    await expect(denied.getByText(/This page could not be found|Page not found/i)).toBeVisible();
    await expect(denied.locator("[data-component], [data-branch]")).toHaveCount(0);
  }
  assert.equal((await denied.request.get(origin + "api/internal/living-map/sessions")).status(), 404);
  checks.push("G · Signed-in identity outside the allowlists is denied the Control Room and the session endpoint");

  await button(panel(mobile), "Notes & decisions").last().click();
  await expect(mobile.getByRole("dialog", { name: "Notes & decisions" }).getByText(observation, { exact: true })).toBeVisible();
  await capture(mobile, "10-mobile-notes", null);
  await mobile.goBack();
  await expect(heading(panel(mobile), "Production")).toBeVisible();
  await panel(mobile).getByRole("button", { name: /All modules$/ }).click();
  await expect(mobile.locator("[data-component]")).toHaveCount(10);
  const tablet = await preview(768, 900);
  await openMap(tablet);
  await capture(tablet, "11-tablet-map", null);
  await inspectProduction(tablet);
  await capture(tablet, "12-tablet-production", null);
  await tablet.goBack();
  await expect(tablet.locator('[data-atlas-id="module:production"]')).toBeVisible();
  await tablet.goBack();
  await expect(tablet.locator("[data-component]")).toHaveCount(10);
  checks.push("H · Focused mobile Production and Notes routes, Back, and no overflow at 390, 768 or 1440px");

  let interrupt;
  await desktop.route("**/api/internal/living-map/workspace", async route => { interrupt = route; });
  await desktop.reload({ waitUntil: "domcontentloaded" });
  await expect(desktop.getByText("Loading Living Map…")).toBeVisible();
  await expect.poll(() => Boolean(interrupt)).toBe(true);
  await interrupt.fulfill({ status: 503, body: "{}" });
  await expect(desktop.getByText("Living Map is unavailable.")).toBeVisible();
  await desktop.unroute("**/api/internal/living-map/workspace");
  await button(desktop, "Retry").click();
  await expect(desktop.locator("[data-component]")).toHaveCount(10);
  assert.deepEqual(errors, []);
  checks.push("Loading, request failure and explicit retry recover the registry without console exceptions");
  await writeFile(join(artifacts, "acceptance.json"), JSON.stringify({ checks, frames, errors, fixture: true, modelTurns: 0 }, null, 2) + "\n");
  console.log(checks.join("\n"));
} finally {
  await browser.close();
}
