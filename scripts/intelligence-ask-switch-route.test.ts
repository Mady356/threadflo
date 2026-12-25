// The Intelligence workspace route with Ask off and on. The database, sign-in and model are stand-ins that count their calls.
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { pathToFileURL } from "node:url";
import { ASK_ACTIONS, ASK_OFF_MESSAGE } from "../lib/intelligence/ask-switch";

const root = pathToFileURL(process.cwd() + "/").href;
const calls: string[] = [];
const count = (name: string, answer: unknown = {}) => async (...args: unknown[]) => { calls.push(name); return typeof answer === "function" ? answer(...args) : answer; };
const actor = { userId: "30000000-0000-4000-8000-000000000001", businessId: "30000000-0000-4000-8000-000000000002", businessGroupId: "30000000-0000-4000-8000-000000000003", role: "owner", isDemo: true };
const UUID = /^[0-9a-f-]{36}$/;

mock.module(new URL("lib/server/intelligence-workspace.ts", root).href, { namedExports: {
  withIntelligenceReadCache: (work: () => unknown) => work(),
  intelligenceActor: async () => actor, // signing in is not a write and is not counted
  uuid: (value: unknown) => { if (!UUID.test(String(value))) throw Error("Invalid identifier"); return String(value); },
  checked: (result: { data?: unknown }) => result?.data,
  db: () => { calls.push("db"); throw Error("the database must not be reached"); },
  allowedEntities: count("allowedEntities", []), scope: count("scope"), thread: count("thread", { id: "t", context: {} }), purchase: count("purchase"), proposal: count("proposal", { requester: actor.userId, status: "ready" }),
  prepare: count("prepare"), command: count("command"), chatDetails: count("chatDetails", { chat: { id: "t" }, runs: [] }), salesReport: count("salesReport"), eligibleApprovers: count("eligibleApprovers"),
  send: count("send", (_actor: unknown, body: { question: string }) => ({ chat: { id: "t" }, runs: [{ question: body.question }] })),
  defaultReport: () => ({}), domainAllowed: () => true,
} });
mock.module(new URL("lib/server/intelligence-reports.ts", root).href, { namedExports: {
  executeReport: count("executeReport", { id: "r", title: "Sales this month" }), reportSnapshot: count("reportSnapshot"), allRows: count("allRows", []),
} });

const id = (n: number) => `30000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const bodies: Record<(typeof ASK_ACTIONS)[number], object> = {
  create: { id: id(10), entity: id(20), domain: "business", title: "Made-up chat" },
  message: { threadId: id(10), runId: id(11), question: "How are sales this month?" },
  attach: { id: id(10), recordId: id(12), kind: "purchase" },
  "analyse-document": { entity: id(20), id: id(13) },
  prepare: { threadId: id(10), amount: 120 },
  "prepare-due-date": { threadId: id(10), jobId: id(14), due: "2027-01-10" },
  proposal: { id: id(15), command: "apply", expected: null },
  refresh: { id: id(15), amount: 130 },
  rename: { id: id(10), title: "Made-up name" }, pin: { id: id(10), value: true }, archive: { id: id(10), value: true }, delete: { id: id(10) },
};
const realFetch = globalThis.fetch;
let network = 0;
async function post(body: object) {
  const { POST } = await import("../app/api/intelligence/workspace/route");
  calls.length = 0; network = 0;
  globalThis.fetch = (async () => { network++; throw Error("no network in this test"); }) as typeof fetch;
  try {
    const response = await POST(new Request("https://shop.invalid/api/intelligence/workspace", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json(), calls: [...calls], network };
  } finally { globalThis.fetch = realFetch; }
}
const withSwitch = async <T>(value: string | undefined, work: () => Promise<T>) => {
  const before = process.env.INTELLIGENCE_ASK_ENABLED;
  if (value === undefined) delete process.env.INTELLIGENCE_ASK_ENABLED; else process.env.INTELLIGENCE_ASK_ENABLED = value;
  try { return await work(); } finally { if (before === undefined) delete process.env.INTELLIGENCE_ASK_ENABLED; else process.env.INTELLIGENCE_ASK_ENABLED = before; }
};

test("off (the default): every Ask action is refused in plain words, with no model call and nothing saved", async () => {
  for (const value of [undefined, "0", "true"]) await withSwitch(value, async () => {
    for (const action of ASK_ACTIONS) {
      const answer = await post({ action, ...bodies[action] });
      assert.equal(answer.status, 403, action);
      assert.deepEqual(answer.body, { error: ASK_OFF_MESSAGE, askEnabled: false }, action);
      assert.deepEqual(answer.calls, [], action); // not the database, not send(), not a proposal
      assert.equal(answer.network, 0, action);
    }
  });
});

test("off: a report still runs", async () => {
  await withSwitch(undefined, async () => {
    const answer = await post({ action: "report", entity: id(20), definition: { kind: "sales", period: "month" } });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { report: { id: "r", title: "Sales this month" } });
    assert.deepEqual(answer.calls, ["executeReport"]);
  });
});

test("on: a question goes to send() exactly once, as before", async () => {
  await withSwitch("1", async () => {
    const answer = await post({ action: "message", ...bodies.message });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { chat: { id: "t" }, runs: [{ question: "How are sales this month?" }] });
    assert.deepEqual(answer.calls, ["send"]);
    // The other Ask actions reach their own code again instead of the refusal.
    for (const action of ASK_ACTIONS.filter((a) => a !== "message")) {
      const other = await post({ action, ...bodies[action] });
      assert.notEqual(other.body.error, ASK_OFF_MESSAGE, action);
      assert.ok(other.calls.length > 0 || action === "analyse-document", action);
    }
  });
});
