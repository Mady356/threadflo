import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const app = new URL(process.env.THREADFLO_ENGINEERING_ORIGIN ?? "http://127.0.0.1:3710");
const auth = new URL(process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN ?? "http://127.0.0.1:3701/__fixture/operator");
if ([app, auth].some(url => url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password)) {
  throw new Error("Use the local synthetic fixture and loopback application.");
}
const output = process.env.THREADFLO_BROWSER_ARTIFACTS ?? "/private/tmp/threadflo-living-map-proof";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const room = new URL("/internal/control-room", app).href;
const map = room + "/map";
const catalog = map + "?catalog=1";
const observe = "module:observability";
const production = "module:production";
const notesURL = new URL("/api/internal/living-map/notes", app).href;
const workspaceURL = new URL("/api/internal/living-map/workspace", app).href;
const verifiedRevision = "7b769f5abd714ea856daae68a0a75fa424bd1d6b";
const evidenceText = "Map acceptance note " + new Date().toISOString();
const finalNote = evidenceText + " resolved";
const failed = [];
const checks = [];
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const section = (page, name) => page.getByRole("region", { name, exact: true });
const screen = (page, name) => page.getByRole("heading", { name, exact: true });
const headingNavigation = page => page.getByRole("navigation", { name: "Workspace records" });
const panel = page => page.getByRole("complementary", { name: "Component inspector" });

async function inspectModule(page, id) {
  await section(page, "Component map").locator('[data-component="' + id + '"]').click();
  await expect(page.locator('[data-atlas-id="' + id + '"]')).toBeVisible();
  await page.getByRole("link", { name: "Open inspector", exact: true }).click();
  await expect(panel(page)).toBeVisible();
}
const showEvidence = page => panel(page).getByText("Evidence and related work", { exact: true }).click();

try {
  const founder = await browser.newContext({ viewport: { width: 1440, height: 940 } });
  const page = await founder.newPage();
  page.on("pageerror", error => failed.push(error.message));
  await page.goto(auth.href);
  await page.goto(room);
  await page.getByRole("link", { name: "Living Map", exact: true }).click();
  await expect(page).toHaveTitle("Living Map | Threadflo");
  await expect(page).toHaveURL(map);
  // The HQ opens on Today. The App part of the Map lists the four merchant modules.
  await expect(page.getByRole("heading", { name: "Today", exact: true })).toBeVisible({ timeout: 25000 });
  await page.getByRole("navigation", { name: "Threadflo HQ" }).getByRole("link", { name: "Map", exact: true }).click();
  const branches = section(page, "Journey map").locator("[data-branch]");
  await expect(branches).toHaveCount(4, { timeout: 25000 });
  const modules = await branches.evaluateAll(items => items.map(item => "module:" + item.dataset.branch));
  expect(modules).toEqual(["module:purchase", production, "module:sales", "module:more"]);
  await page.getByText("Tools", { exact: true }).click();
  await page.getByRole("link", { name: "Component index", exact: true }).click();
  await expect(page).toHaveURL(catalog);
  const canvas = section(page, "Component map");
  await expect(canvas.locator('[data-component="' + production + '"]')).toBeVisible({ timeout: 25000 });
  const data = await (await page.request.get(workspaceURL)).json();
  const expected = data.registry.components.filter(item => item.kind === "module").map(item => item.id).sort();
  const actual = await canvas.locator("[data-component]").evaluateAll(items => items.map(item => item.dataset.component).sort());
  // More is a journey on the map. Its underlying records remain in the ten-card index.
  expect(actual).toEqual(expected.filter(id => id !== "module:more"));
  expect([...new Set([...actual, ...modules])].sort()).toEqual(expected);
  expect(data.work.goals.some(goal => goal.followUp?.integration?.receipt.revision === verifiedRevision)).toBe(true);
  checks.push("Control Room → real registry and exact historical integration revision");
  await page.screenshot({ path: join(output, "living-map-desktop.png") });

  await inspectModule(page, production);
  await expect(panel(page).getByRole("heading", { name: "Production", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/component=module%3Aproduction/);
  await button(panel(page), "Connections →").click();
  const connections = page.getByRole("complementary", { name: "Connection details" });
  await expect(screen(connections, "Production")).toBeVisible();
  for (const edge of data.registry.edges.filter(edge => edge.kind === "depends_on" && edge.from === production)) {
    await expect(connections.locator('a[href*="component=' + encodeURIComponent(edge.to) + '"]')).toBeVisible();
  }
  await connections.getByRole("link", { name: "Open Production", exact: true }).click();
  await showEvidence(page);
  await button(panel(page), "View verification, deployment and source evidence").click();
  await expect(panel(page).getByRole("link", { name: "app/production", exact: true })).toBeVisible();
  await page.reload();
  await expect(panel(page).getByRole("heading", { name: "Production", exact: true })).toBeVisible();
  await expect(panel(page).getByRole("heading", { name: "Source and contracts" })).toBeVisible();
  await button(panel(page), "Overview").click();
  await showEvidence(page);
  await button(panel(page), "Browse workflows and components").click();
  const child = data.registry.edges.find(edge => edge.kind === "belongs_to" && edge.to === production
    && data.registry.components.find(item => item.id === edge.from)?.kind === "workflow");
  expect(child).toBeTruthy();
  await canvas.locator('[data-component="' + child.from + '"]').click();
  await expect(page).toHaveURL(new RegExp("component=" + encodeURIComponent(child.from)));
  await expect(page.locator('[data-atlas-id="' + child.from + '"]')).toBeVisible();
  await page.goBack();
  await canvas.getByRole("button", { name: /All areas$/ }).click();
  await button(page, "Search workflows and components").click();
  const search = page.getByRole("searchbox", { name: "Search areas and components" });
  await search.fill("post purchase inward");
  await expect(canvas.locator('[data-component="workflow:purchase.inward"]')).toBeVisible();
  await expect(canvas.locator('[data-component="' + production + '"]')).toHaveCount(0);
  await search.clear();
  await expect(canvas.locator("[data-component]")).toHaveCount(10);
  checks.push("stable IDs, direct dependencies, workflow drill-down, search, and deep-link reload");

  await inspectModule(page, production);
  await showEvidence(page);
  await button(panel(page), "View related work").click();
  expect(data.origins.filter(origin => data.registry.components.find(item => item.id === production).findings.includes(origin.id))
    .some(origin => origin.executable)).toBe(false);
  await expect(panel(page).getByText(/Current execution policy does not cover|No supported engineering origin/)).toBeVisible();
  await inspectModule(page, observe);
  await showEvidence(page);
  await panel(page).getByRole("link", { name: "Manage component notes", exact: true }).click();
  const notes = section(page, "Component notes");
  await expect(section(page, "Accepted decisions")).toBeVisible();
  await notes.getByRole("textbox", { name: "Observation", exact: true }).fill(evidenceText);
  await notes.getByText("Link evidence", { exact: true }).click();
  await notes.getByRole("combobox", { name: "Related finding" }).selectOption("TF-13");
  await button(notes, "Save observation").click();
  await expect(notes.getByText("Note saved.", { exact: true })).toBeVisible();
  const scopedURL = page.url();
  await page.reload();
  const firstCard = notes.getByRole("article").filter({ hasText: evidenceText });
  await expect(firstCard).toBeVisible();
  await firstCard.getByText("Version and source", { exact: true }).click();
  await button(firstCard, "Edit note").click();

  const second = await page.context().newPage();
  await second.goto(scopedURL);
  const otherNotes = section(second, "Component notes");
  const editCard = otherNotes.getByRole("article").filter({ hasText: evidenceText });
  await editCard.getByText("Version and source", { exact: true }).click();
  await button(editCard, "Edit note").click();
  await notes.getByRole("textbox", { name: "Observation", exact: true }).fill(finalNote);
  await notes.getByRole("combobox", { name: "Status" }).selectOption("resolved");
  await button(notes, "Save observation").click();
  await expect(notes.getByText(finalNote, { exact: true })).toBeVisible();
  await otherNotes.getByRole("textbox", { name: "Observation", exact: true }).fill("This conflicting edit must remain unsaved");
  await button(otherNotes, "Save observation").click();
  await expect(otherNotes.getByText(/The note changed in another window/)).toBeVisible();
  await expect(otherNotes.getByRole("textbox", { name: "Observation", exact: true })).toHaveValue("This conflicting edit must remain unsaved");
  await button(otherNotes, "Load latest version").click();
  await expect(otherNotes.getByRole("textbox", { name: "Observation", exact: true })).toHaveValue(finalNote);
  await otherNotes.getByRole("combobox", { name: "Status" }).selectOption("archived");
  await button(otherNotes, "Save observation").click();
  const finalCard = otherNotes.getByRole("article").filter({ hasText: finalNote });
  if (!(await finalCard.getByText("Edit history", { exact: true }).isVisible())) await finalCard.getByText("Version and source", { exact: true }).click();
  await expect(finalCard.getByText(/Version 3 · archived/)).toBeVisible();
  await finalCard.getByText("Edit history", { exact: true }).click();
  await expect(finalCard.getByText(/Version 1 · open/)).toBeVisible();
  await expect(finalCard.getByText(/Version 2 · resolved/)).toBeVisible();
  await expect(finalCard.getByText(/Version 3 · archived/)).toBeVisible();
  await second.screenshot({ path: join(output, "living-map-notes.png") });
  await second.close();
  checks.push("persistent notes, two-window conflict, resolution, archival, and immutable version history");

  const invalid = { id: crypto.randomUUID(), component: "module:invented", expectedVersion: 0, text: "Fixture", status: "open", links: {} };
  const post = (context, body) => context.request.post(notesURL, { data: body, headers: { Origin: app.origin } });
  expect((await post(page, invalid)).status()).toBe(400);
  expect((await post(page, { ...invalid, component: observe, executionAuthority: "grant" })).status()).toBe(400);
  expect((await post(page, { ...invalid, component: production, links: { finding: "TF-13" } })).status()).toBe(400);
  const ordinary = await browser.newContext();
  const other = await ordinary.newPage();
  await other.goto(new URL("/__fixture/non-operator", auth).href);
  await other.goto(catalog + "&component=module%3Aobservability&inspector=notes");
  await expect(other.getByText("Local founder access is required to read or edit working notes.")).toBeVisible();
  expect((await other.request.get(notesURL + "?component=module%3Aobservability")).status()).toBe(404);
  expect((await post(other, { ...invalid, component: observe })).status()).toBe(404);
  await ordinary.close();
  checks.push("founder-only notes, server-validated components and links, and no new execution authority");

  await page.goto(catalog + "&component=module%3Aobservability&inspector=work");
  const receiptGoal = data.work.goals.find(goal => goal.followUp?.state === "verified" && goal.origin.id === "TF-13");
  await panel(page).getByText("Preview session context", { exact: true }).click();
  await panel(page).getByRole("textbox", { name: "Session goal", exact: true }).fill("Inspect the existing local receipt");
  await button(panel(page), "Prepare context").click();
  await panel(page).getByText("Session context JSON", { exact: true }).click();
  await expect(panel(page).locator("pre")).toContainText('"executionAuthority": null');
  await panel(page).getByRole("link", { name: receiptGoal.objective, exact: true }).click();
  await expect(page).toHaveURL(new RegExp("id=" + receiptGoal.id + "&component=module%3Aobservability"));
  await expect(section(page, "Follow-up verification").getByText(verifiedRevision, { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to component", exact: true }).click();
  await expect(panel(page).getByRole("heading", { name: "Observability", exact: true })).toBeVisible();
  await panel(page).getByRole("link", { name: "Open scoped intake · TF-13", exact: true }).click();
  await expect(section(page, "Linked goal intake").getByText("TF-13", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to component", exact: true }).click();
  await headingNavigation(page).getByRole("link", { name: "Improvements", exact: true }).click();
  await expect(screen(page, "Needs you")).toBeVisible();
  await page.screenshot({ path: join(output, "living-map-improvements.png") });
  await headingNavigation(page).getByRole("link", { name: "History", exact: true }).click();
  const history = section(page, "History");
  await history.getByRole("button", { name: new RegExp(receiptGoal.objective) }).first().click();
  const result = page.getByRole("complementary", { name: "Recorded result" });
  await result.getByText("Evidence chain", { exact: true }).click();
  await expect(result.getByText("Integration checks recorded", { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: join(output, "living-map-history.png") });
  checks.push("component → existing goal → same component, supported intake, Improvements, and revision-bound History");

  await page.route(workspaceURL, route => route.fulfill({ status: 503, json: { error: "fixture_unavailable" } }));
  await page.reload();
  await expect(page.getByText("Living Map is unavailable.", { exact: true })).toBeVisible();
  await expect(page.locator("[data-component]")).toHaveCount(0);
  await page.unroute(workspaceURL);
  await button(page, "Retry").click();
  await expect(section(page, "History")).toBeVisible();
  await page.getByRole("navigation", { name: "Map directories" }).getByRole("link", { name: "Modules", exact: true }).click();
  await expect(page.locator("[data-component]")).toHaveCount(10);
  await page.goto(catalog + "&component=module%3Amissing");
  await expect(page.getByText("This component is unavailable. Choose a registered item below.")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(catalog + "&component=module%3Aobservability");
  await expect(panel(page).getByRole("heading", { name: "Observability", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: join(output, "living-map-compact.png") });
  await panel(page).getByRole("button", { name: /All modules$/ }).click();
  await inspectModule(page, production);
  await expect(panel(page).getByRole("heading", { name: "Production", exact: true })).toBeVisible();
  await expect(section(page, "Component map")).toBeHidden();
  await expect(page.locator("nextjs-portal").locator("[data-nextjs-dialog-overlay]")).toHaveCount(0);
  expect(failed).toEqual([]);
  checks.push("explicit recovery, unknown component, focused 390px detail, no runtime exceptions");
  console.log(JSON.stringify({ result: "pass", source: data.registry.revision, checks }, null, 2));
} finally {
  await browser.close();
}
