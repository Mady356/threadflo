import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const app = new URL(process.env.THREADFLO_ENGINEERING_ORIGIN ?? "http://127.0.0.1:3720");
const auth = new URL(process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN ?? "http://127.0.0.1:3721/__fixture/operator");
assert([app, auth].every(url => url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password));
const target = process.env.THREADFLO_BROWSER_ARTIFACTS ?? "/private/tmp/threadflo-scoped-browser";
const state = process.env.THREADFLO_ENGINEERING_STATE_DIR;
assert(state?.startsWith("/private/tmp/threadflo-shared-sessions-qa"), "Use a dedicated synthetic fixture directory");
const authority = join(state, "decision-authority.fixture");
let priorDocument = "";
try { priorDocument = await readFile(authority, "utf8"); }
catch (error) { if (error.code !== "ENOENT") throw error; }
await writeFile(authority, "Synthetic fixture deliberately missing its decision section.\n" + priorDocument.split("\n")
  .filter(line => line.startsWith("THREADFLO_DECISION_V1 ")).join("\n"), { mode: 0o600 });
const endpoint = app.origin + "/api/internal/living-map/sessions";
const production = "module:production";
const token = "A".repeat(43);
const path = app.origin + "/internal/control-room/map";
const title = "Production barcode scanning · " + new Date().toISOString().slice(11, 19);
const observation = "The matching product should be easier to find.";
const firstWording = "After a successful Production barcode scan, navigate directly to the matching product.";
const laterWording = "Open the matching product directly after checking its identity.";
const checks = [];
const failed = [];
let mcp;
let mcpLines;

await mkdir(target, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const details = (page, name) => page.getByText(name, { exact: true });
const watch = (page) => {
  page.on("pageerror", error => failed.push(error.message));
};
async function founder(context) {
  const page = await context.newPage();
  watch(page);
  await page.goto(auth.href, { waitUntil: "domcontentloaded", timeout: 90000 });
  return page;
}
async function post(context, body) {
  return context.request.post(endpoint, { headers: { origin: app.origin }, data: body });
}
async function client(body, query = "", credential = token) {
  return fetch(endpoint + query, {
    headers: { authorization: "Bearer " + credential, ...(body && { "content-type": "application/json" }) },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
}
async function view(context, session) {
  const result = await context.request.get(endpoint + "?session=" + session);
  assert.equal(result.status(), 200);
  return result.json();
}
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 940 } });
  const page = await founder(context);
  await page.goto(path + "?catalog=1");
  await expect(page).toHaveTitle("Living Map | Threadflo");
  await page.locator('[data-component="' + production + '"]').click({ timeout: 40000 });
  await expect(page.locator('[data-atlas-id="module:production"]')).toBeVisible();
  await page.getByRole("link", { name: "Open inspector", exact: true }).click();
  await page.getByRole("link", { name: "Start session", exact: true }).click();
  await page.getByRole("dialog", { name: "Start session" }).getByLabel("Session goal").fill(title);
  await button(page, "Save session").click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const session = new URL(page.url()).searchParams.get("session");
  assert.match(session, /^[a-f0-9-]{36}$/);
  const initial = await view(context, session);
  assert.deepEqual(initial.session.components, [production]);
  assert.equal(initial.session.budget.modelCalls, 0);
  assert.equal(initial.sync, "fixture");

  await details(page, "Session history and settings").click();
  await details(page, "Edit objective and access").click();
  await page.getByLabel("Authorized principals").fill("client:qa");
  await button(page, "Save changes").click();
  await expect.poll(async () => (await view(context, session)).session.participants.join()).toBe("client:qa");
  await details(page, "Add observation").click();
  await page.getByLabel("Add note").fill(observation);
  await button(page, "Save note").click();
  await expect(page.locator("p").filter({ hasText: observation })).toBeVisible();
  await page.reload();
  await expect(page.locator("p").filter({ hasText: observation })).toBeVisible();
  checks.push("Production session and observation persist after reload");
  const saved = await view(context, session);
  const note = saved.notes[0];

  const request = text => ({ action: "note", key: randomUUID(), session, version: saved.session.version,
    input: { id: note.id, component: production, expectedVersion: note.version, text } });
  const changes = await Promise.all([post(context, request(observation + " First edit.")), post(context, request(observation + " Second edit."))]);
  assert.deepEqual(changes.map(response => response.status()).sort(), [200, 409]);
  checks.push("Two simultaneous edits leave one persisted version and one explicit conflict");
  await page.reload();
  await details(page, "Propose decision").click();
  await page.getByLabel("Proposed wording").fill(firstWording);
  await page.getByLabel("Rationale").fill("Reduce unnecessary navigation.");
  await page.getByLabel("Acceptance criteria (one per line)").fill("An exact barcode selects its product.");
  await page.getByRole("group", { name: "Source observations" }).getByRole("checkbox").check();
  await button(page, "Save proposed decision").click();
  await expect(page.getByRole("heading", { name: firstWording })).toBeVisible();
  const proposal = (await view(context, session)).decisions[0];
  assert.equal(proposal.authority, null);
  assert.equal(proposal.sources[0].id, note.id);
  const wrongAuthority = await client({ action: "approve", key: randomUUID(), session, version: 1,
    input: { id: proposal.id, version: proposal.version } });
  assert.equal(wrongAuthority.status, 409);
  await button(page, "Submit for approval").click();
  await expect(page.getByText("Awaiting approval", { exact: true })).toBeVisible();
  const pending = await view(context, session);
  const denial = await client({ action: "approve", key: randomUUID(), session, version: pending.session.version,
    input: { id: proposal.id, version: pending.decisions[0].version } });
  assert.equal(denial.status, 403);
  await details(page, "Review exact wording for approval").click();
  await button(page, "Approve exact revision").click();
  await expect(page.getByText("Synchronization failed", { exact: true })).toBeVisible();
  const failedApproval = (await view(context, session)).decisions[0];
  assert.equal(failedApproval.status, "sync_failed");
  assert.equal(failedApproval.authority, null);
  assert(failedApproval.approval.by.endsWith("0001"));
  let document = "Threadflo Control Room decision records\n";
  try { document += (await readFile(authority, "utf8")).split("\n").filter(line => line.startsWith("THREADFLO_DECISION_V1 ")).join("\n") + "\n"; }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  await writeFile(authority, document, { mode: 0o600 });
  await button(page, "Retry Brain synchronization").click();
  await expect(page.getByText("Test fixture · Approved and synchronized", { exact: true })).toBeVisible();
  await button(page, "Attach approved revision").click();
  await expect(page.getByText("1 accepted revision(s)", { exact: true })).toBeVisible();
  const synced = await view(context, session);
  const approved = synced.decisions[0];
  assert.equal(approved.authority.mode, "fixture");
  assert.equal(synced.session.pinned.decisions[0].authority.revision, approved.authority.revision);
  checks.push("Founder approved exact wording; failed sync stayed visible; retry verified fixture authority and pinned original observation");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: join(target, "session-desktop.png"), fullPage: false });

  if (!(await button(page, "Pause").isVisible())) await details(page, "Session history and settings").click();
  await button(page, "Pause").click();
  await expect(button(page, "Resume")).toBeVisible();
  const secondContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const second = await founder(secondContext);
  await second.goto(page.url());
  await expect(second.getByRole("heading", { name: title })).toBeVisible();
  await button(second, "Resume").click();
  await expect(button(second, "Edit session")).toBeVisible();
  await second.screenshot({ path: join(target, "session-mobile.png"), fullPage: false });
  assert(await second.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  checks.push("Independent browser context resumes the real persisted session on a 390-pixel viewport");

  const direct = await client(null, "?session=" + session);
  assert.equal(direct.status, 200);
  assert.equal((await direct.json()).session.pinned.decisions[0].authority.revision, approved.authority.revision);
  assert.equal((await client(null, "?session=" + session, "B".repeat(43))).status, 404);
  assert.equal((await client(null, "?component=module%3Aaccounting")).status, 404);
  const current = await view(secondContext, session);
  const add = { action: "note", key: randomUUID(), session, version: current.session.version,
    input: { id: randomUUID(), component: production, expectedVersion: 0, text: "Authorized test client observation." } };
  assert.equal((await client(add)).status, 200);
  assert.equal((await client(add)).status, 200);
  assert.equal((await client({ ...add, input: { ...add.input, text: "Different body" } })).status, 409);
  const afterClientNote = await view(secondContext, session);
  assert.equal(afterClientNote.notes.filter(item => item.id === add.input.id).length, 1);
  assert.equal((await client({ ...add, key: randomUUID(), version: afterClientNote.session.version,
    input: { ...add.input, component: "module:accounting" } })).status, 403);
  assert.equal((await client({ ...add, action: "edit", key: randomUUID(), version: afterClientNote.session.version,
    input: { components: [production, "module:accounting"] } })).status, 403);
  assert.equal((await client({ ...add, action: "handoff", key: randomUUID(), version: afterClientNote.session.version, input: {} })).status, 403);
  checks.push("Scoped client reads the same revision and writes exactly once; cross-scope reads, writes, permission changes and execution refused");

  mcp = spawn(process.execPath, ["scripts/scoped-session-mcp.mjs"], {
    env: { ...process.env, THREADFLO_ENGINEERING_ORIGIN: app.origin, THREADFLO_SCOPED_CLIENT_TOKEN: token }, stdio: ["pipe", "pipe", "pipe"],
  });
  mcpLines = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]();
  async function rpc(id, method, params) {
    mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return id === undefined ? null : JSON.parse((await mcpLines.next()).value);
  }
  assert.equal((await rpc(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "acceptance client", version: "1.0" } })).result.protocolVersion, "2025-11-25");
  await rpc(undefined, "notifications/initialized", {});
  assert((await rpc(2, "tools/list")).result.tools.some(item => item.name === "read_session"));
  const readThroughMcp = JSON.parse((await rpc(3, "tools/call", { name: "read_session", arguments: { session } })).result.content[0].text);
  assert.equal(readThroughMcp.session.pinned.decisions[0].authority.revision, approved.authority.revision);
  checks.push("Independent MCP stdio client negotiated the protocol and read the exact persisted decision");

  await second.reload();
  await button(second, "Prepare engineering handoff").click();
  await expect(second.getByText("Engineering handoff saved. Execution remains locked.", { exact: true })).toBeVisible();
  const handoff = (await view(secondContext, session)).goals[0];
  assert.equal(handoff.status, "paused");
  assert.equal(handoff.context.decisions[0].authority.revision, approved.authority.revision);
  const toolCatalog = (await rpc(20, "tools/list")).result.tools;
  assert(toolCatalog.some(item => item.name === "read_component"));
  const componentResult = JSON.parse((await rpc(19, "tools/call", {
    name: "read_component", arguments: { component: production },
  })).result.content[0].text);
  assert.equal(componentResult.component.id, production);
  assert(componentResult.decisions.some(item => item.id === approved.id && item.authority.revision === approved.authority.revision));
  if (toolCatalog.some(item => item.name === "read_goal")) {
    const throughMcp = JSON.parse((await rpc(21, "tools/call", { name: "read_goal", arguments: { session, goal: handoff.id } })).result.content[0].text);
    assert.equal(throughMcp.goal.context.decisions[0].authority.revision, approved.authority.revision);
    assert.equal(throughMcp.goal.executionScope, undefined);
  }
  const goalsUrl = app.origin + "/api/internal/engineering/workspace";
  const picked = (await (await secondContext.request.get(goalsUrl + "?id=" + handoff.id)).json()).selected;
  assert.equal(picked.stage, "handoff");
  for (const action of ["resume", "approve", "replan", "authorize_delivery", "revalidate_origin"]) {
    const response = await secondContext.request.post(goalsUrl, { headers: { origin: app.origin }, data: {
      action, key: randomUUID(), id: handoff.id, fence: picked.fence, digest: picked.digest,
    } });
    assert.equal(response.status(), 409, action);
  }
  checks.push("Production handoff stored the accepted revision and refused all attempts to start, approve or publish work");

  await details(second, "Propose decision").click();
  await second.getByLabel("Proposed wording").fill(laterWording);
  await second.getByLabel("Rationale").fill("Identity check is required before direct navigation.");
  await second.getByLabel("Supersede approved decision").selectOption(approved.id);
  await button(second, "Save proposed decision").click();
  const later = second.locator("article").filter({ has: second.getByRole("heading", { name: laterWording }) });
  await button(later, "Submit for approval").click();
  await details(later, "Review exact wording for approval").click();
  await button(later, "Approve exact revision").click();
  await expect(second.getByText("Context update available", { exact: true })).toBeVisible();
  const updated = await view(secondContext, session);
  assert.equal(updated.decisions.find(item => item.id === approved.id).status, "superseded");
  assert.equal(updated.changed[0].id, approved.id);
  assert.equal(updated.goals[0].context.decisions[0].authority.revision, approved.authority.revision);
  await expect(button(second, "Prepare engineering handoff")).toBeDisabled();
  checks.push("Supersession exposed stale assumptions and retained the historical decision in the earlier goal");

  const improvements = second.getByRole("link", { name: "Improvements", exact: true });
  await improvements.click();
  await expect(second.getByRole("heading", { name: "Improvements", exact: true })).toBeVisible();
  await expect(second.getByRole("heading", { name: "Needs you", exact: true })).toBeVisible();
  await second.goBack();
  await expect(second.getByRole("heading", { name: "Engineering session", exact: true })).toBeVisible();
  checks.push("The founder can leave a session for Improvements and return to its saved context.");

  const initialHistory = page.url();
  await second.getByRole("link", { name: "View history", exact: true }).click();
  await expect(second.getByRole("heading", { name: "What changed and why", exact: true })).toBeVisible();
  const replacement = updated.decisions.find(item => item.text === laterWording);
  const indexResponse = await secondContext.request.get(endpoint);
  assert.equal(indexResponse.status(), 200);
  const index = await indexResponse.json();
  for (const decision of updated.decisions) {
    const summary = index.decisions.find(item => item.id === decision.id);
    assert.equal(summary.created, decision.created);
    assert.equal(summary.updated, decision.updated);
  }

  await second.reload();
  const dated = second.getByRole("group", { name: "Dated records" });
  const decisionRow = dated.getByRole("button").filter({ hasText: laterWording });
  await expect(decisionRow.locator("time")).toHaveAttribute("datetime", replacement.updated);
  await expect(decisionRow).toContainText("Last changed");
  const recordedTimes = await dated.locator("time").evaluateAll(items => items.map(item => Date.parse(item.dateTime)));
  assert.deepEqual(recordedTimes, [...recordedTimes].sort((a, b) => b - a));
  await decisionRow.click();
  const historyEntry = second.getByRole("link", { name: "Open decision", exact: true });
  const expectedHref = new URL(path).pathname + "?component=module%3Aproduction&area=map&inspector=work&session=" + session + "#decision-" + replacement.id;
  await expect(historyEntry).toHaveAttribute("href", expectedHref);
  await second.screenshot({ path: join(target, "decision-history.png"), fullPage: false });

  // Keep the real session and decision IDs while exercising a legacy index response.
  const olderTime = "2025-01-02T10:30:00.000Z";
  const newerTime = "2025-01-03T10:30:00.000Z";
  const undatedText = "Fixture decision without a recorded time";
  const firstHistoryPage = endpoint + "?history=first";
  await second.route(firstHistoryPage, route => route.fulfill({ json: {
    next: null,
    decisions: [
      { ...index.decisions.find(item => item.id === approved.id), created: olderTime, updated: undefined },
      { ...index.decisions.find(item => item.id === replacement.id), created: "2025-01-01T10:30:00.000Z", updated: newerTime },
      { ...index.decisions.find(item => item.id === approved.id), id: randomUUID(), text: undatedText, created: undefined, updated: undefined },
    ],
  } }));
  await second.reload();
  const olderRow = dated.getByRole("button").filter({ hasText: firstWording });
  await expect(olderRow.locator("time")).toHaveAttribute("datetime", olderTime);
  await expect(olderRow).toContainText("Created");
  await expect(decisionRow.locator("time")).toHaveAttribute("datetime", newerTime);
  await expect(decisionRow).toContainText("Last changed");
  const visibleWording = await dated.getByRole("button").allTextContents();
  assert(visibleWording.findIndex(text => text.includes(laterWording)) < visibleWording.findIndex(text => text.includes(firstWording)));
  await expect(dated.getByRole("button").filter({ hasText: undatedText })).toHaveCount(0);
  const undated = second.locator("details").filter({ has: second.getByText("Records without a recorded time", { exact: true }) });
  await undated.locator("summary").click();
  await expect(undated.getByRole("button").filter({ hasText: undatedText })).toBeVisible();
  await decisionRow.click();
  await second.unroute(firstHistoryPage);
  await historyEntry.click();
  await expect(second).toHaveURL(app.origin + expectedHref);
  await expect(second.getByRole("heading", { name: laterWording })).toBeVisible();
  checks.push("History orders a newer change above a legacy creation date, keeps genuinely undated records separate, and links to the exact Production decision");
  await details(second, "Session history and settings").click();
  await expect(second.getByRole("list", { name: "Session activity" })).toContainText("Founder approval recorded");
  await expect(second.getByRole("list", { name: "Session activity" })).toContainText("Authority revision verified");
  await button(second, "Archive").click();
  await expect(second.getByText(/^Archived ·/)).toBeVisible();
  await page.goto(initialHistory);
  await expect(page.getByText(/^Archived ·/)).toBeVisible();
  await page.screenshot({ path: join(target, "session-history.png"), fullPage: false });
  assert.deepEqual(failed, []);
  checks.push("History links back to exact decision evidence, approvals and handoff; archive retains session");
  await writeFile(join(target, "browser-results.json"), JSON.stringify({ checks, frontendErrors: failed, authorityMode: "fixture",
    modelCalls: 0, session, handoff: handoff.id, approved: approved.authority.revision, baseline: handoff.context.repository }, null, 2) + "\n");
  console.log(checks.join("\n"));
} finally {
  mcp?.kill();
  await browser.close();
}
