import { checkExplorer } from "./atlas-browser-checks.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect as baseExpect } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 60000 });
const origin = new URL(process.env.THREADFLO_ENGINEERING_ORIGIN ?? "http://127.0.0.1:3782");
const gateway = new URL(process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN ?? "http://127.0.0.1:3783/__fixture/operator");
assert([origin, gateway].every(url => url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password));
assert.equal(gateway.pathname, "/__fixture/operator");
const root = origin.origin + "/internal/control-room/map";
const catalog = root + "?catalog=1";
const endpoint = origin.origin + "/api/internal/living-map/sessions";
const artifacts = process.env.THREADFLO_BROWSER_ARTIFACTS ?? "/private/tmp/threadflo-directory-proof";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const errors = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const mapLink = (page, name) => page.getByRole("navigation", { name: "Map directories" }).getByRole("link", { name, exact: true });
const directoryHeading = page => page.getByRole("region", { name: "Component map" }).getByRole("heading", { level: 2 });
const inspector = page => page.getByRole("complementary", { name: "Component inspector" });
const item = (page, id) => page.locator('[data-component="' + id + '"]');
const openItem = id => catalog + "&" + new URLSearchParams({ component: id, area: "map", inspector: "overview" });
const cases = [
  ["products", "70-356", "70-424", [["module:production", "Production", "70-378", "70-438", "70-560", "70-571"]]],
  ["agents", "63-102", "63-364", [["agent:order-operations", "Order Operations", "63-151", "63-411", "65-354", "65-366"]]],
  ["models", "63-233", "63-461", [
    ["model:visual-matching", "Visual matching", "63-282", "63-508", "65-379", "65-391"],
    ["model:internal-intelligence", "Internal intelligence", "70-465", "70-511", "70-538", "70-549"],
  ]],
];
const visual = process.argv.includes("--visual");
await mkdir(artifacts, { recursive: true });

async function signIn(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });
  page.setDefaultNavigationTimeout(90000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(gateway.href, { waitUntil: "domcontentloaded", timeout: 90000 });
  return page;
}
async function capture(page, frame, dialog) {
  await page.evaluate(async () => {
    await document.fonts.load("400 14px Manrope");
    await document.fonts.load("700 24px Manrope");
    await document.fonts.ready;
    if (!document.fonts.check("400 14px Manrope")) throw Error("Manrope did not load");
    window.scrollTo(0, 0);
    document.activeElement?.blur();
  });
  await page.mouse.move(0, 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Horizontal overflow " + frame);
  await expect(page.locator("nextjs-portal [data-nextjs-dialog-overlay]")).toHaveCount(0);
  await expect(page.locator("nextjs-portal [data-issues-count]").filter({ hasText: /^[1-9]/ })).toHaveCount(0);
  await (dialog ?? page).screenshot({ path: join(artifacts, frame + ".png"), animations: "disabled" });
}
async function read(page, query) {
  const response = await page.request.get(endpoint + query);
  assert.equal(response.status(), 200, await response.text());
  return response.json();
}

async function captureDirectories() {
  for (const [width, height] of [[1440, 940], [390, 900]]) {
    const page = await signIn(width, height);
    await page.goto(root);
    await checkExplorer(page);
    for (const [directory, desktopFrame, mobileFrame, items] of cases) {
      const directoryUrl = directory === "products" ? catalog : catalog + "&directory=" + directory;
      await page.goto(directoryUrl, { waitUntil: "domcontentloaded" });
      const roots = page.locator("[data-component]");
      await expect(roots).toHaveCount(directory === "products" ? 10 : directory === "agents" ? 6 : 4);
      await expect(inspector(page)).toHaveCount(0);
      await expect(directoryHeading(page)).toHaveCSS("font-size", width === 1440 ? "31px" : "28px");
      assert.equal(await roots.evaluateAll(cards => new Set(cards.map(card => card.getBoundingClientRect().left)).size), width === 1440 ? 2 : 1);
      await capture(page, width === 1440 ? desktopFrame : mobileFrame);
      for (const [id, name, desktop, mobile, sessionFrame, noteFrame] of items) {
        await item(page, id).click();
        await expect(page).toHaveURL(url => url.searchParams.get("component") === id &&
          url.searchParams.get("explore") === "1" && url.searchParams.get("catalog") === "1");
        await page.getByRole("link", { name: "Open inspector", exact: true }).click();
        const title = inspector(page).getByRole("heading", { name, exact: true });
        await expect(title).toBeVisible();
        await expect(title).toHaveCSS("font-size", "27px");
        if (width === 1440) await expect(directoryHeading(page)).toHaveCSS("font-size", "27px");
        const score = id === "model:visual-matching" ? "2 / 5" : id === "model:internal-intelligence" ? "Not rated" : "3 / 5";
        await expect(inspector(page).locator("[data-assessment]")).toContainText(score);
        if (width === 390) {
          await expect(page.getByRole("region", { name: "Component map" })).toBeHidden();
          assert.equal(await inspector(page).evaluate(node => node.getBoundingClientRect().width), width);
        }
        await capture(page, width === 1440 ? desktop : mobile);
        if (width === 1440) {
          await inspector(page).getByRole("link", { name: "Start session", exact: true }).click();
          const draft = page.getByRole("dialog", { name: "Start session" });
          await expect(draft.getByRole("button", { name: "Save session" })).toBeDisabled();
          await expect(draft).toContainText("/ " + name);
          await capture(page, sessionFrame, draft);
          await button(draft, "Cancel").click();
          await button(inspector(page), "Notes & decisions").click();
          const notes = page.getByRole("dialog", { name: "Notes & decisions" });
          await expect(notes.getByText("No observations recorded.", { exact: true })).toBeVisible();
          await expect(notes.getByText("No approved wording recorded.", { exact: true })).toBeVisible();
          await capture(page, noteFrame, notes);
          await button(notes, "Close").click();
        }
        if (width === 390) await inspector(page).getByRole("button", { name: /^‹\s*All / }).click();
        else await mapLink(page, directory === "products" ? "Modules" : directory === "agents" ? "Agents" : "Technologies").click();
        await expect(page).toHaveURL(directoryUrl);
        await expect(inspector(page)).toHaveCount(0);
      }
    }
    await button(page, "Goal progress guide").click();
    const guide = page.getByRole("dialog", { name: "Goal progress" });
    await expect(guide.getByText("Evidence meets every agreed success criterion.")).toBeVisible();
    const bounds = await guide.boundingBox();
    assert.deepEqual([bounds.width, bounds.height], [352, 553]);
    const close = await button(guide, "Close").boundingBox();
    assert.deepEqual([close.x - bounds.x, close.y - bounds.y, close.width, close.height], [25, 484, 145, 44]);
    await capture(page, width === 1440 ? "70-775" : "70-775-mobile", guide);
    await page.keyboard.press("Escape");
    await expect(guide).toHaveCount(0);
  }
  const tablet = await signIn(768, 900);
  await tablet.goto(catalog);
  await mapLink(tablet, "Technologies").click();
  await expect(directoryHeading(tablet)).toHaveCSS("font-size", "28px");
  await item(tablet, "model:visual-matching").click();
  await tablet.getByRole("link", { name: "Open inspector", exact: true }).click();
  const tabletTitle = inspector(tablet).getByRole("heading", { name: "Visual matching" });
  await expect(tabletTitle).toBeVisible();
  await expect(tabletTitle).toHaveCSS("font-size", "27px");
  await expect(tablet.getByRole("region", { name: "Component map" })).toBeHidden();
  assert.equal((await inspector(tablet).boundingBox()).width, 768);
  await capture(tablet, "tablet");
  await tablet.goBack();
  await expect(tablet.getByRole("link", { name: "Open inspector" })).toBeVisible();
  await tablet.goBack();
  await expect(inspector(tablet)).toHaveCount(0);
  await expect(mapLink(tablet, "Technologies")).toHaveAttribute("aria-current", "page");
  console.log("Captured 14 canonical directory screens, eight scoped dialogs and the guide at desktop and mobile. Verified 768 px overflow and browser Back.");
}

async function verifyWorkflow() {
  const page = await signIn(1440, 940);
  await page.goto(catalog);
  await expect(page.locator("[data-component]")).toHaveCount(10);
  const production = await read(page, "?history=first&component=module%3Aproduction");
  const previous = production.decisions.find(record => record.status === "approved" &&
    record.text === "After a successful Production barcode scan, open the matching product directly.");
  assert(previous?.authority?.mode === "fixture", "Use the fixture with the original Production approval");
  await mapLink(page, "Technologies").click();
  await expect(item(page, "model:visual-matching")).toContainText("Not rated");
  await item(page, "model:visual-matching").click();
  await page.getByRole("link", { name: "Open inspector", exact: true }).click();
  await expect(inspector(page).locator("[data-assessment]")).toHaveText("Not rated");
  await inspector(page).getByText("Evidence and related work").click();
  await expect(inspector(page).getByText("3 photo pairs")).toBeVisible();
  await expect(inspector(page).getByText("Unverified", { exact: true })).toBeVisible();
  await button(inspector(page), "Internal intelligence").click();
  await expect(inspector(page).getByText("Trace one product profile to its sources. Check that missing inputs stay unknown.")).toBeVisible();
  await button(inspector(page), "Visual matching").click();
  await inspector(page).getByRole("link", { name: "Start session", exact: true }).click();
  const goal = "Verify the visual match evidence in fixture " + randomUUID().slice(0, 8);
  const draft = page.getByRole("dialog", { name: "Start session" });
  await expect(draft).toContainText("Technology / Visual matching");
  await draft.getByLabel("Session goal").fill(goal);
  await button(draft, "Save session").click();
  await expect(page.getByRole("heading", { name: goal, exact: true })).toBeVisible();
  const session = new URL(page.url()).searchParams.get("session");
  assert(session && session !== "new");
  const saved = await read(page, "?session=" + session);
  assert.deepEqual(saved.session.components, ["model:visual-matching"]);
  assert.deepEqual(saved.session.pinned.components, ["model:visual-matching"]);
  assert.deepEqual(saved.session.writable, ["model:visual-matching"]);

  const wording = "Keep this synthetic match decision scoped to Visual matching " + randomUUID().slice(0, 8) + ".";
  await page.getByText("Propose decision", { exact: true }).click();
  await page.getByLabel("Proposed wording").fill(wording);
  await page.getByLabel("Rationale").fill("Exercise exact-scope approval without provider access.");
  await button(page, "Save proposed decision").click();
  const proposal = page.locator("article").filter({ has: page.getByRole("heading", { name: wording, exact: true }) });
  await button(proposal, "Submit for approval").click();
  await proposal.getByText("Review exact wording for approval", { exact: true }).click();
  await button(proposal, "Approve exact revision").click();
  await expect(proposal.getByText("Test fixture · Approved and synchronized", { exact: true })).toBeVisible();
  const approved = (await read(page, "?session=" + session)).decisions.find(record => record.text === wording);
  assert.equal(approved.authority.mode, "fixture");
  await button(proposal, "Attach approved revision").click();
  await expect.poll(async () => (await read(page, "?session=" + session)).session.pinned.decisions[0]?.authority.revision).toBe(approved.authority.revision);
  await button(page, "Prepare engineering handoff").click();
  await expect(page.getByText("Engineering handoff saved. Execution remains locked.", { exact: true })).toBeVisible();
  const withGoal = await read(page, "?session=" + session);
  assert.equal(withGoal.goals[0].context.decisions[0].authority.revision, approved.authority.revision);
  assert(saved.session.pinned.repository);
  assert.equal(withGoal.goals[0].context.repository, saved.session.pinned.repository);
  assert.equal(withGoal.goals[0].executionScope, undefined);

  await page.goto(openItem("model:visual-matching"));
  await page.reload();
  await expect(inspector(page).getByText(wording, { exact: true })).toBeVisible();
  await button(inspector(page), "Notes & decisions").click();
  const notes = page.getByRole("dialog", { name: "Notes & decisions" });
  const accepted = notes.getByRole("article").filter({ has: page.getByRole("link", { name: wording, exact: true }) });
  await accepted.getByText("Exact wording revision", { exact: true }).click();
  await expect(accepted.getByText(approved.authority.revision, { exact: true })).toBeVisible();
  await button(notes, "Close").click();
  await inspector(page).getByText("Evidence and related work").click();
  await button(inspector(page), "Internal intelligence").click();
  await button(inspector(page), "Notes & decisions").click();
  await expect(notes.getByText("No approved wording recorded.")).toBeVisible();
  assert.equal((await read(page, "?history=first&component=model%3Ainternal-intelligence")).decisions.some(record => record.id === approved.id), false);
  await button(notes, "Close").click();
  await page.getByRole("link", { name: "History", exact: true }).click();
  await page.getByLabel("Filter by component").selectOption("model:visual-matching");
  const record = page.getByRole("group", { name: "Dated records" }).getByRole("button").filter({ hasText: wording });
  await expect(record).toBeVisible();
  await record.click();
  await expect(page.getByRole("complementary", { name: "Recorded result" })
    .getByText(approved.authority.revision, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open decision", exact: true }).click();
  await expect(page.locator("#decision-" + approved.id).getByRole("heading", { name: wording })).toBeVisible();
  const historyDestination = page.url();
  assert.equal(new URL(historyDestination).searchParams.get("session"), session);
  assert.equal(new URL(historyDestination).hash, "#decision-" + approved.id);

  const token = process.env.THREADFLO_SCOPED_CLIENT_TOKEN;
  assert(token && /^[A-Za-z0-9_-]{43,100}$/.test(token), "Supply the private Production fixture credential");
  const oldView = await fetch(endpoint + "?session=" + previous.sessionId, { headers: { authorization: "Bearer " + token } });
  assert.equal(oldView.status, 200, "Verify the other scoped client is functional first");
  const headers = { authorization: "Bearer " + token };
  assert.equal((await fetch(endpoint + "?session=" + session, { headers })).status, 404);
  assert.equal((await fetch(endpoint + "?history=first&component=model%3Avisual-matching", { headers })).status, 404);
  const denied = await fetch(endpoint, { method: "POST", headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ action: "propose", session, key: randomUUID(), version: withGoal.session.version,
      input: { id: randomUUID(), text: "An unauthorized proposed change.", rationale: "Scope regression check.", components: ["model:visual-matching"] } }) });
  assert.equal(denied.status, 404);

  await page.goto(openItem("agent:order-operations"));
  await inspector(page).getByText("Evidence and related work").click();
  await button(inspector(page), "Stock reservations").click();
  await expect(inspector(page).getByRole("heading", { name: "Stock reservations" })).toBeVisible();
  await page.goBack();
  await inspector(page).getByRole("link", { name: "Start session", exact: true }).click();
  await expect(draft).toContainText("Agent / Order Operations");
  const orderGoal = "Verify the Order Operations scope " + randomUUID().slice(0, 8);
  await draft.getByLabel("Session goal").fill(orderGoal);
  await button(draft, "Save session").click();
  await expect(page.getByRole("heading", { name: orderGoal, exact: true })).toBeVisible();
  const orderSession = new URL(page.url()).searchParams.get("session");
  assert.deepEqual((await read(page, "?session=" + orderSession)).session.pinned.components, ["agent:order-operations"]);
  console.log(JSON.stringify({ source: saved.session.pinned.repository, session, decision: approved.id, revision: approved.authority.revision,
    handoff: withGoal.goals[0].id, historyDestination, orderSession, originalProduction: previous.id, crossScopeDenied: true }, null, 2));
}

try {
  await (visual ? captureDirectories() : verifyWorkflow());
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
