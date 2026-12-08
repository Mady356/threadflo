import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import type { Decision, DecisionHistory, ScopedSession } from "../lib/living-map/scoped-session";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import { openState } from "./engineering-control-plane/local-state.mjs";

const origin = new URL(process.env.THREADFLO_ENGINEERING_ORIGIN ?? "http://127.0.0.1:3776");
const auth = new URL(process.env.THREADFLO_ENGINEERING_BROWSER_LOGIN ?? "http://127.0.0.1:3777/__fixture/operator");
assert([origin, auth].every(url => url.protocol === "http:" && url.hostname === "127.0.0.1" && !url.username && !url.password));
assert.equal(auth.pathname, "/__fixture/operator");
const state = process.env.THREADFLO_ENGINEERING_STATE_DIR;
assert(state?.startsWith("/private/tmp/threadflo-shared-sessions-qa-v2-history-feed-"), "Use the dedicated synthetic History ledger");
const artifacts = process.env.THREADFLO_BROWSER_ARTIFACTS ?? "/private/tmp/threadflo-decision-history-proof";
const production = "module:production";
const sales = "module:sales";
const founder = "54000000-0000-4000-8000-000000000001";
const otherFounder = "54000000-0000-4000-8000-000000000002";
const timestamp = (day: number, month = "11") => `2026-${month}-${String(day).padStart(2, "0")}T12:00:00.000Z`;
const fixtureId = (number: number) => "00000000-0000-4000-8000-" + String(number).padStart(12, "0");
const targetSession = fixtureId(86);
const endpoint = origin.origin + "/api/internal/living-map/sessions";
const map = origin.origin + "/internal/control-room/map";
const targetText = "Fixture Production decision that must survive the first page";
const decisions: { id: string; sessionId: string; text: string; at: string | null; visible: boolean; node: string }[] = [];

const { store } = openState(state, SharedKnowledge);
const ledger = store as SharedKnowledge;
function session(number: number, updated: string, components = [production], creator = founder, participants: string[] = []) {
  const value: ScopedSession = {
    id: fixtureId(number), version: 1, title: "History fixture session " + number, objective: "Rehearse History ordering.",
    creator, participants, components, writable: components, status: "active", created: timestamp(1, "10"), updated,
    decisions: [], findings: [], notes: [], linkedGoals: [], budget: { modelCalls: 0 },
    pinned: { schemaVersion: 1, repository: null, registry: 1, components, decisions: [], findings: [], evidence: [], constraints: [], verification: [] },
  };
  if (!ledger.session(value.id)) ledger.saveSession(value);
  return value;
}
function decision(session: ScopedSession, number: number, text: string, updated?: string, created?: string) {
  const id = fixtureId(number);
  const value: Decision = {
    id, sessionId: session.id, version: 1, status: "draft", text, rationale: "Synthetic History acceptance record.",
    criteria: [], components: [session.components[0]], evidence: [], discussion: [], sources: [], previous: null, author: session.creator,
    created: created ?? timestamp(1, "10"), updated: updated ?? timestamp(1, "10"), approval: null, authority: null, syncError: null,
  };
  // Older serialized records may have either timestamp absent.
  if (!ledger.decision(id)) ledger.saveDecision(Object.assign(value, { created, updated }));
  decisions.push({ id, sessionId: session.id, text, node: value.components[0], at: updated ?? created ?? null, visible: session.creator === founder });
}
try {
  ledger.transaction(() => {
    for (let index = 0; index < 4; index++) {
      const busy = session(100 + index, timestamp(9 + index));
      for (let row = 0; row < 13; row++) {
        decision(busy, 1000 + index * 100 + row, `Fixture decision from busy session ${index}, entry ${row}`, timestamp(2));
      }
      if (index === 3) decision(busy, 1400, "Fixture legacy recent creation", undefined, timestamp(3));
    }
    const target = session(86, timestamp(8), [production], founder, ["client:history", "client:limited"]);
    decision(target, 2000, targetText, timestamp(4), timestamp(1));
    for (let row = 1; row < 16; row++) {
      decision(target, 2000 + row, "Fixture older Production decision " + row, timestamp(1));
    }
    decision(target, 2016, "Fixture undated Production decision A");
    decision(target, 2017, "Fixture undated Production decision B");
    const quiet = session(87, timestamp(1, "10"), [production], founder, ["client:history"]);
    decision(quiet, 2101, "Fixture recent decision outside the first forty sessions", timestamp(5));
    for (let row = 0; row < 38; row++) decision(quiet, 2200 + row, "Fixture undated prior decision " + row);
    const salesSession = session(88, timestamp(7), [sales]);
    decision(salesSession, 2102, "Fixture Sales decision", timestamp(6));
    for (let index = 0; index < 37; index++) {
      const inaccessible = session(300 + index, timestamp(6), [production], otherFounder);
      decision(inaccessible, 3000 + index, "Inactive for this founder " + index, timestamp(15));
    }
    const wrongComponent = session(399, timestamp(6), [production, sales], otherFounder, ["client:limited"]);
    decision(wrongComponent, 3999, "Fixture decision outside permitted component scope", timestamp(18));
  });
} finally { ledger.close(); }

async function main() {
  await mkdir(artifacts, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(auth.href, { waitUntil: "domcontentloaded" });
    await page.goto(map + "?area=history");
    await expect(page).toHaveTitle("Living Map | Threadflo");
    const dated = page.getByRole("group", { name: "Dated records" });
    const legacy = await page.request.get(endpoint);
    assert.equal(legacy.status(), 200);
    const index = await legacy.json();
    assert.equal(index.decisions.length, 40);
    assert(!index.decisions.some((item: Decision) => item.text === targetText));
    assert(!index.decisions.some((item: Decision) => item.text === "Fixture legacy recent creation"));
    if (process.argv.includes("--reproduce")) {
      await expect(dated.getByRole("button").filter({ hasText: "Fixture decision from busy session" }).first()).toBeVisible({ timeout: 25000 });
      await expect(dated.getByRole("button").filter({ hasText: targetText })).toHaveCount(0);
      await page.screenshot({ path: join(artifacts, "before.png") });
      console.log("Baseline reproduced: 40 older decisions appear in History while the more recent Production decision is absent.");
      return;
    }

    const expected = decisions.filter(item => item.visible).sort((a, b) =>
      (b.at ?? "").localeCompare(a.at ?? "") || a.id.localeCompare(b.id));
    const loadPage = async (cursor = "first", component?: string) => {
      const query = new URLSearchParams({ history: cursor });
      if (component) query.set("component", component);
      const result = await page.request.get(endpoint + "?" + query);
      assert.equal(result.status(), 200, await result.text());
      return result.json() as Promise<DecisionHistory>;
    };
    const first = await loadPage();
    assert(first.next);
    const second = await loadPage(first.next);
    assert(second.next);
    const last = await loadPage(second.next);
    assert.equal(last.next, null);
    for (const [position, result] of [first, second, last].entries()) {
      assert.deepEqual(result.decisions.map(item => item.id), expected.slice(40 * position, 40 * (position + 1)).map(item => item.id));
    }
    assert.equal(first.decisions.at(-1)?.updated, second.decisions[0].updated, "The first boundary crosses equal timestamps");
    assert.equal(second.decisions.at(-1)?.created, undefined, "The second boundary crosses undated decisions");
    const salesPage = await loadPage("first", sales);
    assert.deepEqual(salesPage.decisions.map(item => item.id), expected.filter(item => item.node === sales).map(item => item.id));
    assert.equal(salesPage.next, null);
    console.log(`History returned all ${expected.length} authorized decisions across three pages with no skips or repeats, including tied and undated boundaries.`);

    const scoped = await browser.newContext();
    const pinned = { authorization: "Bearer " + "C".repeat(43) };
    const scopedResult = await scoped.request.get(endpoint + "?history=first", { headers: pinned });
    assert.equal(scopedResult.status(), 200);
    const scopedPage: DecisionHistory = await scopedResult.json();
    assert.deepEqual(scopedPage.decisions.map(item => item.id), expected.filter(item => item.sessionId === targetSession).map(item => item.id));
    assert.equal(scopedPage.next, null);
    assert.equal((await scoped.request.get(endpoint + "?history=first&component=module%3Asales", { headers: pinned })).status(), 404);
    const replay = await scoped.request.get(endpoint + "?history=" + first.next, { headers: pinned });
    assert.equal(replay.status(), 200);
    assert.deepEqual((await replay.json()).decisions.map((item: Decision) => item.id), scopedPage.decisions.slice(1).map(item => item.id));
    const limited = await scoped.request.get(endpoint + "?history=first", { headers: { authorization: "Bearer " + "D".repeat(43) } });
    assert.equal(limited.status(), 200);
    assert.deepEqual((await limited.json()).decisions.map((item: Decision) => item.id), scopedPage.decisions.map(item => item.id));
    assert.equal((await scoped.request.get(endpoint + "?history=first")).status(), 401);
    await scoped.close();
    for (const query of ["history=invalid", "history=first&history=first", "history=first&session=" + targetSession]) {
      assert.equal((await page.request.get(endpoint + "?" + query)).status(), 400);
    }
    console.log("Pinned bearer access stayed within its session, even with another shared session and a founder cursor. Component scope also rejected a broader shared session.");

    const target = dated.getByRole("button").filter({ hasText: targetText });
    await expect(target.locator("time")).toHaveAttribute("datetime", timestamp(4), { timeout: 25000 });
    await expect(target).toContainText("Last changed");
    const legacyRow = dated.getByRole("button").filter({ hasText: "Fixture legacy recent creation" });
    await expect(legacyRow).toContainText("Created");
    await expect(legacyRow.locator("time")).toHaveAttribute("datetime", timestamp(3));
    await page.reload();
    await expect(target).toBeVisible();
    await target.click();
    const openDecision = page.getByRole("link", { name: "Open decision", exact: true });
    const href = await openDecision.getAttribute("href");
    assert(href);
    const destination = new URL(href, origin);
    assert.equal(destination.searchParams.get("session"), targetSession);
    assert.equal(destination.hash, "#decision-" + fixtureId(2000));
    await page.screenshot({ path: join(artifacts, "after.png") });
    await openDecision.click();
    await expect(page).toHaveURL(destination.href);
    await expect(page.locator(destination.hash).getByRole("heading", { name: targetText })).toBeVisible();

    await page.goto(map + "?area=history");
    const filter = page.getByLabel("Filter by component");
    await filter.selectOption(sales);
    await expect(dated.getByRole("button").filter({ hasText: "Fixture Sales decision" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Load older decisions" })).toHaveCount(0);
    await filter.selectOption(production);
    await expect(target).toBeVisible();
    const older = dated.getByRole("button").filter({ hasText: "Fixture older Production decision 15" });
    await expect(older).toHaveCount(0);
    await page.getByRole("button", { name: "Load older decisions" }).click();
    await expect(older).toBeVisible();
    const undated = page.locator("details").filter({ has: page.getByText("Records without a recorded time", { exact: true }) });
    await undated.locator("summary").click();
    await expect(undated.getByRole("button").filter({ hasText: "Fixture undated Production decision A" })).toBeVisible();
    await expect(dated.getByRole("button").filter({ hasText: "Fixture undated Production decision" })).toHaveCount(0);
    await page.getByRole("button", { name: "Load older decisions" }).click();
    await expect(undated.getByRole("button").filter({ hasText: "Fixture undated prior decision 37" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Load older decisions" })).toHaveCount(0);
    assert.deepEqual(errors, []);
    console.log("Browser retained the recent Production decision through refresh and opened its exact anchor. Component filters, older decisions, and the undated section stayed usable.");
  } finally { await browser.close(); }
}

void main().catch(error => { console.error(error); process.exitCode = 1; });
