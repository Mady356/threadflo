import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect as baseExpect } from "@playwright/test";

const expect = baseExpect.configure({ timeout: 60000 });
const origin = "http://127.0.0.1:3780";
const gateway = "http://127.0.0.1:3781/__fixture/operator";
const map = origin + "/internal/control-room/map";
const endpoint = origin + "/api/internal/living-map/sessions";
const model = "model:visual-matching";
const intelligence = "model:internal-intelligence";
const production = "module:production";
const agent = "agent:order-operations";
const source = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const fixtureEvidence = "https://github.com/Mady356/threadflo/blob/" + source + "/docs/release/control-room-v2-assessment/synthetic-fixture.md";
const evidence = fixtureEvidence + "#visual-matching";
const rationale = "Synthetic fixture evidence: three labeled pairs show limited progress.";
const milestone = "Synthetic fixture milestone: review the remaining labeled pairs.";
const out = process.env.THREADFLO_BROWSER_ARTIFACTS;
assert(out);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const inspector = page => page.getByRole("complementary", { name: "Component inspector" });
const navigate = (page, url) => page.goto(url, { waitUntil: "commit" });
const decisionArticle = (page, id) => page.locator("#decision-" + id);
const locationFor = item => map + "?" + new URLSearchParams({ catalog: "1", component: item, area: "map", inspector: "overview" });
const exact = (page, name) => page.getByText(name, { exact: true });

async function signIn() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  page.setDefaultNavigationTimeout(90000);
  await page.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  await page.goto(gateway, { waitUntil: "commit" });
  const { designFixture, notesAllowed } = await get(page, origin + "/api/internal/living-map/workspace");
  assert.equal(designFixture, false);
  assert.equal(notesAllowed, true);
  return page;
}
async function get(page, url) {
  const result = await page.evaluate(async address => {
    const response = await fetch(address, { cache: "no-store", signal: AbortSignal.timeout(60000) });
    return { status: response.status, body: await response.json() };
  }, url);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
}
async function view(page, session) {
  return get(page, endpoint + "?session=" + session);
}
function envelope(action, session, version, input) {
  return { action, key: randomUUID(), session, version, input };
}
async function scoped(token, args) {
  return fetch(endpoint, { redirect: "error", method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(args) });
}
function proposeThroughMcp(args, token) {
  const payload = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "propose_assessment", arguments: args } },
  ].map(line => JSON.stringify(line)).join("\n") + "\n";
  const output = execFileSync(process.execPath, ["scripts/scoped-session-mcp.mjs"], {
    input: payload, encoding: "utf8", timeout: 20000,
    env: { PATH: process.env.PATH, THREADFLO_ENGINEERING_ORIGIN: origin, THREADFLO_SCOPED_CLIENT_TOKEN: token },
  });
  const result = output.trim().split("\n").map(JSON.parse).find(message => message.id === 2);
  assert.equal(Boolean(result?.result?.isError || result?.error), false, output);
}
async function scoreOnMap(page, item, score) {
  await navigate(page, locationFor(item));
  await expect(page.locator(`[data-component="${item}"]`)).toContainText(score);
  await expect(inspector(page).locator("[data-assessment]")).toContainText(score);
  // Every score must agree across the legacy deep link, the overview and the card.
  await inspector(page).getByRole("link", { name: /^Explore / }).click();
  await expect(page.locator('[data-atlas-id="' + item + '"]')).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Progress and discussion" }).locator("[data-assessment]")).toContainText(score);
  await page.getByRole("link", { name: "Open inspector", exact: true }).click();
  await expect(inspector(page).locator("[data-assessment]")).toContainText(score);
}
async function openSession(page, item, title, participant) {
  await navigate(page, locationFor(item));
  await inspector(page).getByRole("link", { name: "Start session" }).click();
  const dialog = page.getByRole("dialog", { name: "Start session" });
  await dialog.getByLabel("Session goal").fill(title);
  await dialog.getByRole("button", { name: "Save session" }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const session = new URL(page.url()).searchParams.get("session");
  assert.equal((await view(page, session)).sync, "fixture");
  if (participant) {
    await page.getByRole("button", { name: "Edit session" }).click();
    await page.getByLabel("Authorized principals").fill(participant);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByLabel("Authorized principals")).toHaveValue(participant);
    await expect.poll(async () => (await view(page, session)).session.participants).toContain(participant);
  }
  return { session, href: page.url() };
}
async function proposeFromUi(page, score, proof = evidence, reason = rationale, nextMilestone = milestone) {
  await exact(page, "Propose a goal assessment").click();
  await page.locator('select[name="score"]').selectOption(String(score));
  await page.getByLabel("How does the evidence support this rating?").fill(reason);
  await page.getByLabel("Evidence links (one HTTPS URL per line)").fill(proof);
  if (score < 5) await page.getByLabel("Next milestone").fill(nextMilestone);
  await page.getByRole("button", { name: "Save assessment proposal" }).click();
  const session = new URL(page.url()).searchParams.get("session");
  const article = page.locator("article[id^='decision-']").filter({ hasText: "Goal progress · " + score + " / 5" });
  await expect(article).toContainText("Test fixture · Proposed");
  const id = (await article.getAttribute("id")).replace(/^decision-/, "");
  await article.getByRole("button", { name: "Submit for approval" }).click();
  await expect(article).toContainText("Awaiting approval");
  assert.equal((await view(page, session)).decisions.find(item => item.id === id)?.status, "awaiting_approval");
  return id;
}
async function approve(page, id) {
  const article = decisionArticle(page, id);
  await exact(article, "Review exact assessment for approval").click();
  await expect(article.getByRole("link", { name: /synthetic-fixture[.]md#/ })).toBeVisible();
  await article.getByRole("button", { name: "Approve exact revision" }).click();
  await expect(article).toContainText("Test fixture · Approved assessment");
  await exact(article, "Approval and source evidence").click();
  await expect(article.locator("code")).toHaveText(/^[a-f0-9]{64}$/);
  return article.locator("code").innerText();
}

async function verifyInternalIntelligence() {
  const founder = await signIn();
  const evidence = fixtureEvidence + "#internal-intelligence";
  const nextMilestone = "Synthetic fixture milestone: trace one complete profile, including missing inputs.";
  const checks = [];
  async function verifyStatus(stage, score, review, publishedRevision = undefined) {
    await navigate(founder, locationFor(intelligence));
    await founder.reload({ waitUntil: "commit" });
    const panel = inspector(founder);
    const status = panel.locator("dl div").filter({ has: founder.getByText("Review status", { exact: true }) }).locator("dd");
    await expect(founder.locator('[data-component="model:internal-intelligence"]')).toContainText(score);
    await expect(panel.locator("[data-assessment]")).toHaveText(publishedRevision ? score + " · Approved" : score);
    await expect(status).toBeVisible();
    const observed = await status.innerText();
    console.log(stage + ": " + score + " / " + observed);
    await founder.screenshot({ path: join(out, stage + ".png"), animations: "disabled" });
    await expect(status).toHaveText(review);
    await expect(panel.getByText("Proof needed", { exact: true })).toBeVisible();
    await expect(panel.getByText("End-to-end trace", { exact: true })).toBeVisible();
    const workspace = await get(founder, origin + "/api/internal/living-map/workspace");
    assert.equal(workspace.assessments[intelligence]?.revision, publishedRevision);
    checks.push({ stage, score, review, proofNeeded: "End-to-end trace", ...(publishedRevision && { revision: publishedRevision }) });
  }

  await verifyStatus("unrated", "Not rated", "Awaiting assessment");
  const session = await openSession(founder, intelligence, "Synthetic Internal intelligence assessment");
  const first = await proposeFromUi(founder, 2, evidence, "Synthetic fixture evidence: one profile can be traced to two sample source records.", nextMilestone);
  await verifyStatus("first-pending", "Not rated", "Awaiting assessment");
  await navigate(founder, session.href);
  const revision = await approve(founder, first);
  await verifyStatus("approved", "2 / 5", "Assessment approved", revision);
  await navigate(founder, session.href);
  const replacement = await proposeFromUi(founder, 4, evidence, "Synthetic fixture evidence for a replacement rating to review.", nextMilestone);
  await verifyStatus("replacement-pending", "2 / 5", "Assessment approved", revision);
  const receipt = { source, item: intelligence, session: session.session, approved: { decision: first, score: 2, revision },
    pendingReplacement: { decision: replacement, score: 4 }, checks };
  await writeFile(join(out, "internal-intelligence-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify(receipt, null, 2));
}

async function verifyAssessmentWorkflow() {
  const tokens = JSON.parse(await readFile(process.env.THREADFLO_ASSESSMENT_FIXTURE_GRANTS, "utf8"));
  const founder = await signIn();
  await scoreOnMap(founder, model, "Not rated");
  await scoreOnMap(founder, intelligence, "Not rated");
  console.log("PASS design mode off and both models initially unrated");
  const initial = await openSession(founder, model, "Synthetic Visual matching assessment walkthrough", "client:assessment-model");
  let sessionView = await view(founder, initial.session);
  const goal = sessionView.components[0].goal;
  assert(goal);
  const id = randomUUID();
  proposeThroughMcp({ key: randomUUID(), session: initial.session, version: sessionView.session.version,
    input: { id, item: model, goal, score: 2, rationale, evidence: [evidence], milestone } }, tokens.model);
  sessionView = await view(founder, initial.session);
  const proposal = sessionView.decisions.find(item => item.id === id);
  assert.equal(proposal.status, "proposed");
  const submit = await scoped(tokens.model,
    envelope("submit_decision", initial.session, sessionView.session.version, { id, version: proposal.version }));
  assert.equal(submit.status, 200, await submit.text());
  sessionView = await view(founder, initial.session);
  const pending = sessionView.decisions.find(item => item.id === id);
  const deniedApproval = await scoped(tokens.model,
    envelope("approve", initial.session, sessionView.session.version, { id, version: pending.version }));
  assert.equal(deniedApproval.status, 403);
  await scoreOnMap(founder, model, "Not rated");
  console.log("PASS scoped MCP proposal, pending score and founder-only approval");
  await navigate(founder, initial.href);
  const revision = await approve(founder, id);
  await decisionArticle(founder, id).getByRole("button", { name: "Attach approved revision" }).click();
  const createHandoff = founder.getByRole("button", { name: "Prepare engineering handoff" });
  await expect(createHandoff).toBeEnabled();
  await expect.poll(async () => (await view(founder, initial.session)).session.pinned.decisions[0]?.authority.revision).toBe(revision);
  await createHandoff.click();
  await expect(founder.getByText("Engineering handoff saved. Execution remains locked.")).toBeVisible();
  const handoff = (await view(founder, initial.session)).goals[0];
  assert.equal(handoff.context.decisions[0].assessment.revision, revision);
  assert.equal(handoff.context.decisions[0].assessment.assessment.goal, goal);
  const reopened = await signIn();
  await scoreOnMap(reopened, model, "2 / 5");
  await exact(inspector(reopened), "Test fixture · Assessment rationale and evidence").click();
  await expect(inspector(reopened)).toContainText(rationale);
  await expect(inspector(reopened)).toContainText(milestone);
  await expect(inspector(reopened).getByRole("link", { name: evidence })).toHaveAttribute("href", evidence);
  console.log("PASS fresh founder browser shows approved 2 / 5, rationale and evidence");
  await reopened.screenshot({ path: join(out, "visual-matching-approved.png") });
  await reopened.getByRole("link", { name: "History", exact: true }).click();
  await reopened.waitForURL(url => url.searchParams.get("area") === "history");
  await reopened.reload({ waitUntil: "commit" });
  const row = reopened.getByRole("group", { name: "Dated records" }).getByRole("button", { name: /Goal progress · 2 \/ 5/ });
  await expect(row).toContainText("Last changed");
  await row.click();
  const open = reopened.getByRole("link", { name: "Open decision", exact: true });
  await expect(open).toHaveAttribute("href", /#decision-/);
  await open.click();
  await reopened.waitForURL(url => url.hash === "#decision-" + id);
  assert.equal(new URL(reopened.url()).searchParams.get("session"), initial.session);
  assert.equal(new URL(reopened.url()).hash, "#decision-" + id);
  await exact(decisionArticle(reopened, id), "Approval and source evidence").click();
  await expect(decisionArticle(reopened, id).locator("code")).toHaveText(revision);

  console.log("PASS refreshed History opens the original session and exact revision");
  const next = await openSession(reopened, model, "Synthetic Visual matching follow-up");
  const nextId = await proposeFromUi(reopened, 3);
  await scoreOnMap(reopened, model, "2 / 5");
  await navigate(reopened, next.href);
  const nextRevision = await approve(reopened, nextId);
  assert.notEqual(nextRevision, revision);
  await scoreOnMap(reopened, model, "3 / 5");
  await scoreOnMap(reopened, intelligence, "Not rated");
  await navigate(reopened, initial.href);
  await exact(reopened, "Linked engineering goals").click();
  await exact(reopened, "Planning context").click();
  await expect(reopened.getByRole("link", { name: "Open pinned assessment" })).toHaveAttribute("href", /#decision-/);
  await reopened.getByRole("link", { name: "Open pinned assessment" }).click();
  await reopened.waitForURL(url => url.hash === "#decision-" + id);
  assert.equal(new URL(reopened.url()).hash, "#decision-" + id);
  await expect(decisionArticle(reopened, id)).toContainText("Superseded");
  await exact(decisionArticle(reopened, id), "Approval and source evidence").click();
  await expect(decisionArticle(reopened, id).locator("code")).toHaveText(revision);
  const preserved = (await view(reopened, initial.session)).goals.find(item => item.id === handoff.id);
  assert.equal(preserved.context.decisions[0].authority.revision, revision);

  console.log("PASS pending replacement preserves 2 / 5 and superseded handoff opens original revision");
  const product = await openSession(reopened, production, "Synthetic Production assessment", "client:assessment-production");
  const productView = await view(reopened, product.session);
  const productScore = await scoped(tokens.production, envelope("propose_assessment", product.session, productView.session.version,
    { id: randomUUID(), item: model, goal, score: 4, rationale, evidence: [evidence], milestone }));
  assert.deepEqual([productScore.status, await productScore.json()], [403, { error: "scope_denied" }]);
  const modelSession = await scoped(tokens.production, envelope("propose_assessment", initial.session, (await view(reopened, initial.session)).session.version,
    { id: randomUUID(), item: model, goal, score: 4, rationale, evidence: [evidence], milestone }));
  assert.deepEqual([modelSession.status, await modelSession.json()], [404, { error: "not_found" }]);
  const productId = await proposeFromUi(reopened, 4, fixtureEvidence + "#production", "Synthetic fixture evidence: piece movement.");
  await approve(reopened, productId);
  await scoreOnMap(reopened, production, "4 / 5");

  await openSession(reopened, agent, "Synthetic agent assessment");
  const agentId = await proposeFromUi(reopened, 5, fixtureEvidence + "#order-operations", "Synthetic fixture evidence: a complete order exception trace.");
  await approve(reopened, agentId);
  await scoreOnMap(reopened, agent, "5 / 5");
  await expect(inspector(reopened)).toContainText("Goal met.");
  await scoreOnMap(reopened, model, "3 / 5");
  const workspace = await get(reopened, origin + "/api/internal/living-map/workspace");
  assert.equal(workspace.assessments[model].revision, nextRevision);
  assert.deepEqual(Object.keys(workspace.assessments).sort(), [agent, model, production].sort());
  console.log("PASS cross-scope denial and shared product and agent rating reads");
  const receipt = { source,
    signIn: gateway, item: locationFor(model), visual: { session: initial.session, decision: id, score: 2, revision },
    handoff: handoff.id, superseding: { session: next.session, decision: nextId, score: 3, revision: nextRevision },
    product: { decision: productId, score: 4 }, agent: { decision: agentId, score: 5 }, designFixture: false };
  await writeFile(join(out, "fixture-receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log(JSON.stringify(receipt, null, 2));
}

try {
  if (process.argv.includes("--internal-intelligence")) await verifyInternalIntelligence();
  else await verifyAssessmentWorkflow();
} finally { await browser.close(); }
