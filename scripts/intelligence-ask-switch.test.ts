// Ask is off unless the server has INTELLIGENCE_ASK_ENABLED=1: what counts as Ask, and the lock inside send().
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ALWAYS_ON_ACTIONS, ASK_ACTIONS, ASK_OFF_MESSAGE, ASK_SWITCH, askRefusal, askSwitchedOn, workspaceFlags } from "../lib/intelligence/ask-switch";

test("Ask is on only for the exact value 1", () => {
  for (const off of [undefined, "", " ", "0", "true", "on", "yes", "11", "1x"]) assert.equal(askSwitchedOn(off), false, String(off));
  assert.equal(askSwitchedOn("1"), true);
  assert.equal(askSwitchedOn(" 1 "), true);
  assert.equal(ASK_SWITCH, "INTELLIGENCE_ASK_ENABLED");
});

test("the workspace bootstrap tells the browser, and says off by default", () => {
  assert.deepEqual(workspaceFlags({}), { ask: false, startFromFiles: false, shopOrders: false });
  assert.deepEqual(workspaceFlags({ INTELLIGENCE_ASK_ENABLED: "0" }), { ask: false, startFromFiles: false, shopOrders: false });
  assert.deepEqual(workspaceFlags({ INTELLIGENCE_ASK_ENABLED: "1" }), { ask: true, startFromFiles: false, shopOrders: false });
  const route = readFileSync("app/api/workspace/bootstrap/route.ts", "utf8");
  // Both answers the route can give carry the flags.
  assert.equal(route.match(/NextResponse\.json\(\{/g)?.length, 3); // two workspaces and the error
  assert.equal(route.match(/flags: ?workspaceFlags\(\)/g)?.length, 2);
  // The switch is not a browser value.
  assert.doesNotMatch(readFileSync("lib/intelligence/ask-switch.ts", "utf8"), /process\.env\.NEXT_PUBLIC/);
});

test("every Intelligence action is either Ask or always on, never both, never neither", () => {
  const route = readFileSync("app/api/intelligence/workspace/route.ts", "utf8");
  const post = route.slice(route.indexOf("async function handlePOST"));
  const inRoute = [...new Set([...post.matchAll(/action === "([a-z-]+)"/g)].map((m) => m[1]))].sort();
  assert.deepEqual([...ASK_ACTIONS, ...ALWAYS_ON_ACTIONS].sort(), inRoute);
  assert.equal(new Set([...ASK_ACTIONS, ...ALWAYS_ON_ACTIONS]).size, ASK_ACTIONS.length + ALWAYS_ON_ACTIONS.length);
  // The route refuses before it does anything for an action.
  assert.ok(post.indexOf("askRefusal(action)") > 0 && post.indexOf("askRefusal(action)") < post.indexOf('action === "'));
});

test("off refuses every Ask action in plain words; reports and record checks carry on; on refuses nothing", () => {
  for (const action of ASK_ACTIONS) assert.deepEqual(askRefusal(action, false), { status: 403, body: { error: "Ask is not switched on for this shop yet.", askEnabled: false } });
  for (const action of [...ALWAYS_ON_ACTIONS, "something-else", undefined, null, 7]) assert.equal(askRefusal(action, false), null);
  for (const action of [...ASK_ACTIONS, ...ALWAYS_ON_ACTIONS]) assert.equal(askRefusal(action, true), null);
  assert.equal(ASK_OFF_MESSAGE, "Ask is not switched on for this shop yet.");
});

test("send() itself refuses while off: no model call and nothing saved", async () => {
  const { send } = await import("../lib/server/intelligence-workspace");
  const actor = { userId: "30000000-0000-4000-8000-000000000001", businessId: "30000000-0000-4000-8000-000000000002", businessGroupId: "30000000-0000-4000-8000-000000000003", role: "owner", isDemo: true } as never;
  const question = { threadId: "30000000-0000-4000-8000-000000000010", runId: "30000000-0000-4000-8000-000000000011", question: "How are sales this month?" };
  const realFetch = globalThis.fetch, saved = { ...process.env };
  let requests = 0;
  globalThis.fetch = (async () => { requests++; throw Error("no network in this test"); }) as typeof fetch;
  // A model key that would be used if the lock let the question through.
  process.env.OPENAI_API_KEY = "made-up";
  delete process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL;
  try {
    for (const off of [undefined, "", "0", "true"]) {
      if (off === undefined) delete process.env.INTELLIGENCE_ASK_ENABLED; else process.env.INTELLIGENCE_ASK_ENABLED = off;
      await assert.rejects(send(actor, question), (e: Error & { status?: number }) => e.message === ASK_OFF_MESSAGE && e.status === 403);
    }
    assert.equal(requests, 0);
    // On: the lock steps aside and the question goes on to the database as before.
    process.env.INTELLIGENCE_ASK_ENABLED = "1";
    // (This test has no database, so it stops there, with the database's own message.)
    await assert.rejects(send(actor, question), (e: Error) => e.message !== ASK_OFF_MESSAGE && /supabase|database|network/i.test(e.message));
  } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
