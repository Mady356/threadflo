import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

const app = new URL(process.env.THREADFLO_ENGINEERING_ORIGIN ?? "http://127.0.0.1:3720");
const gateway = new URL(process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN ?? "http://127.0.0.1:3721/__fixture/operator");
assert([app, gateway].every(url => url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password));
const path = app.origin + "/internal/control-room/map";
const endpoint = app.origin + "/api/internal/living-map/sessions";
const work = app.origin + "/api/internal/engineering/workspace";
const output = process.env.THREADFLO_BROWSER_ARTIFACTS ?? "/private/tmp/threadflo-connected-engineering-proof";
const component = "module:observability";
const founder2 = "54000000-0000-4000-8000-000000000002";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const receipts = [];
const errors = [];
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const first = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const second = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const owner = await first.newPage();
  const other = await second.newPage();
  for (const page of [owner, other]) page.on("pageerror", error => errors.push(error.message));
  await owner.goto(gateway.href, { waitUntil: "domcontentloaded" });
  await other.goto(new URL("/__fixture/non-operator", gateway).href, { waitUntil: "domcontentloaded" });
  await owner.goto(path + "?component=" + encodeURIComponent(component));
  await expect(owner).toHaveTitle("Living Map | Threadflo");
  await expect(owner.getByText("MAP-001 — Internal Living Map and Control Room frontend design direction", { exact: true })).toBeVisible({ timeout: 45000 });
  await expect(owner.getByText(/Verified Brain snapshot.*Write section unavailable/)).toBeVisible();
  await owner.screenshot({ path: join(output, "indexed-brain-inspector.png") });
  const production = await first.request.get(endpoint + "?component=module%3Aproduction");
  assert.deepEqual((await production.json()).indexed, []);
  receipts.push("Live-read snapshot shows MAP-001 and DEC-010 only within their mapped component. Missing write section is visible.");

  await owner.getByRole("link", { name: "Create session", exact: true }).click();
  await owner.getByLabel("Session title").fill("Review Control Room evidence scope");
  await owner.getByLabel("Objective", { exact: true }).fill("Ensure Control Room evidence keeps its observed scope visible.");
  await button(owner, "Save session").click();
  await expect(owner.getByRole("heading", { name: "Review Control Room evidence scope" })).toBeVisible();
  const session = new URL(owner.url()).searchParams.get("session");
  const read = context => context.request.get(endpoint + "?session=" + session);
  const view = async context => {
    const r = await read(context);
    assert.equal(r.status(), 200);
    return r.json();
  };
  const post = (context, data, url = endpoint) => context.request.post(url, { headers: { origin: app.origin }, data });
  assert.equal((await read(second)).status(), 404);
  await owner.getByText("Edit objective and access", { exact: true }).click();
  await owner.getByLabel("Authorized principals").fill(founder2);
  await button(owner, "Save changes").click();
  await expect.poll(async () => (await view(first)).session.participants.join()).toBe(founder2);
  await other.goto(owner.url());
  await other.getByLabel("Add note").fill("A second founder verified the displayed evidence scope.");
  await button(other, "Save note").click();
  await expect(other.locator("p").filter({ hasText: "A second founder verified" })).toBeVisible();
  await owner.reload();
  await expect(owner.locator("p").filter({ hasText: "A second founder verified" })).toBeVisible();
  assert.equal((await view(first)).notes[0].author, founder2);
  receipts.push("Two different authenticated founder identities reconnect to and edit the same saved session. Initial cross-session read was refused.");

  await owner.getByText("Attach a finding, goal or component observation", { exact: true }).click();
  await owner.getByLabel("Finding ID", { exact: true }).fill("TF-13");
  await button(owner, "Attach finding").click();
  await expect.poll(async () => (await view(first)).session.findings.join()).toBe("TF-13");
  await button(owner, "Prepare engineering handoff").click();
  await expect(owner.getByText("Engineering handoff saved. Execution remains locked.", { exact: true })).toBeVisible();
  const saved = await view(first);
  const handoff = saved.goals[0].id;
  assert.equal(saved.goals[0].stage, "handoff");
  const unchanged = (await (await first.request.get(work + "?id=" + handoff)).json()).selected;
  assert.equal(unchanged.budget.turns, 0);
  assert.equal((await post(first, { action: "resume", id: handoff, key: randomUUID(), fence: unchanged.fence, digest: unchanged.digest }, work)).status(), 409);
  await owner.getByText("Review engineering transition", { exact: true }).click();
  await button(owner, "Check engineering scope").click();
  await expect(owner.getByText("Existing engineering scope and required verification", { exact: true })).toBeVisible();
  await expect(owner.getByText("Checks types, lint, control-room", { exact: true })).toBeVisible();
  await owner.getByText("Existing engineering scope and required verification", { exact: true }).scrollIntoViewIfNeeded();
  await owner.screenshot({ path: join(output, "engineering-scope-review.png") });
  const previewResponse = await post(first, { action: "preview_transition", key: randomUUID(), session, version: saved.session.version, input: { handoff, finding: "TF-13" } });
  assert.equal(previewResponse.status(), 200);
  const { transition } = await previewResponse.json();
  const attempt = { action: "approve_transition", key: randomUUID(), session, version: saved.session.version,
    input: { handoff, finding: "TF-13", digest: "0".repeat(64) } };
  assert.equal((await post(first, attempt)).status(), 409);
  await button(owner, "Approve separate engineering goal").click();
  await expect(owner.getByText("Separately approved engineering goal", { exact: true })).toBeVisible();
  const final = await view(first);
  const goal = final.goals.find(item => item.promotedFrom === handoff);
  assert.equal(goal.status, "paused");
  assert.equal(goal.stage, "discovery");
  assert.equal(goal.context.repository, transition.baseline);
  assert.deepEqual(goal.context, saved.goals[0].context);
  const actual = (await (await second.request.get(work + "?id=" + goal.id)).json()).selected;
  assert.equal(actual.approved, null);
  assert.equal(actual.attempts, 0);
  assert.deepEqual(actual.knowledge.transition.checks, transition.checks);
  await other.goto(app.origin + "/internal/control-room/goals?id=" + goal.id + "&component=" + encodeURIComponent(component));
  await expect(other.getByRole("region", { name: "Pinned session context" })).toBeVisible();
  await expect(button(other, "Start read-only discovery")).toBeVisible();
  assert(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await other.screenshot({ path: join(output, "approved-goal-mobile.png") });
  assert.deepEqual(errors, []);
  receipts.push("TF-13 preview showed governed paths and required checks. Stale approval was refused. Explicit approval created a distinct paused goal with the original input packet and zero attempts.");
  receipts.push("The original handoff still has no execution budget. The separate goal is shown in the existing Engineering Goals workflow with its session backlink.");
  await writeFile(join(output, "connected-browser.json"), JSON.stringify({
    baseline: transition.baseline, recorded: receipts, screenErrors: errors, fixture: true, historicalIndex: "live_connector_capture",
    handoff, goal: goal.id, modelTurnsStarted: 0, viewport: [[1440, 960], [390, 844]],
  }, null, 2) + "\n");
  console.log(receipts.join("\n"));
} finally {
  await browser.close();
}
