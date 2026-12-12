import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hostedHqChatGptPrincipal, hostedHqChatGptTools } from "../lib/living-map/hosted-hq-chatgpt";
import { hostedHqChatGptReader, isHqChatGptAuthorizationId } from "../lib/observability/hosted-hq-chatgpt-config";
import { SharedKnowledge } from "../lib/living-map/shared-knowledge";
import type { ScopedSession } from "../lib/living-map/scoped-session";
import { WorkspaceStore } from "./engineering-control-plane/phase4/state.mjs";

const owner = randomUUID();
const unrelated = randomUUID();
const client = randomUUID();
const issuer = "https://abcdefghijklmnopqrst.supabase.co/auth/v1";
const home = "https://hq.example.com";

test("HQ consent accepts the provider's opaque authorization ID and rejects malformed values", () => {
  const opaqueId = "Ab3_-Fg8Yk2Mn6QwBx7Lp1CzTs5Ur4Je";
  assert.equal(isHqChatGptAuthorizationId(opaqueId), true);
  assert.equal(isHqChatGptAuthorizationId(randomUUID()), true);
  for (const value of [undefined, [opaqueId], opaqueId.slice(1), opaqueId + "&", "a".repeat(36)]) {
    assert.equal(isHqChatGptAuthorizationId(value), false);
  }
});

test("HQ ChatGPT validates the OAuth client, issuer, audience, and the specific signed-in founder", t => {
  const oldOperators = process.env.THREADFLO_OPERATOR_USER_IDS;
  const oldFounders = process.env.THREADFLO_ENGINEERING_FOUNDER_IDS;
  process.env.THREADFLO_OPERATOR_USER_IDS = `${owner},${unrelated}`;
  process.env.THREADFLO_ENGINEERING_FOUNDER_IDS = `${owner},${unrelated}`;
  t.after(() => {
    if (oldOperators === undefined) delete process.env.THREADFLO_OPERATOR_USER_IDS;
    else process.env.THREADFLO_OPERATOR_USER_IDS = oldOperators;
    if (oldFounders === undefined) delete process.env.THREADFLO_ENGINEERING_FOUNDER_IDS;
    else process.env.THREADFLO_ENGINEERING_FOUNDER_IDS = oldFounders;
  });
  const accepted = { sub: owner, iss: issuer, aud: "authenticated", role: "authenticated", client_id: client };
  assert.equal(hostedHqChatGptPrincipal(accepted, issuer, client, owner), owner);
  for (const unexpected of [
    { client_id: undefined }, { client_id: randomUUID() }, { iss: home }, { aud: "other" },
    { sub: unrelated }, { is_anonymous: true }, { role: "service_role" },
  ]) assert.equal(hostedHqChatGptPrincipal({ ...accepted, ...unexpected }, issuer, client, owner), null);
});

test("reader mode only recognizes the isolated non-pilot hosted configuration", () => {
  const env = {
    THREADFLO_HOSTED_HQ: "1", THREADFLO_HQ_CHATGPT_READER: "1", VERCEL_ENV: "preview",
    SATVASEEKR_APP_ENV: "staging", THREADFLO_HQ_SUPABASE_REF: "abcdefghijklmnopqrst",
    NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    THREADFLO_ENGINEERING_ORIGIN: "https://chatgpt-reader.example.com", THREADFLO_HQ_CHATGPT_HOME: home,
  };
  assert.equal(hostedHqChatGptReader(env)?.issuer, issuer);
  for (const override of [{ VERCEL_ENV: "production" }, { THREADFLO_HQ_CHATGPT_HOME: env.THREADFLO_ENGINEERING_ORIGIN },
    { THREADFLO_HQ_CHATGPT_READER: "0" }, { SUPABASE_SERVICE_ROLE_KEY: "forbidden" },
    { THREADFLO_HQ_INTEGRATION_PILOT: "1" }]) assert.equal(hostedHqChatGptReader({ ...env, ...override }), null);
});

test("the read-only catalog filters sessions before paging and rejects reads outside founder scope", t => {
  const dir = mkdtempSync(join(tmpdir(), "threadflo-hq-chatgpt-test-"));
  const filename = join(dir, "ledger.sqlite");
  const store = new SharedKnowledge(filename);
  const goals = new WorkspaceStore(filename);
  t.after(() => { goals.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });
  const stamp = "2026-12-10T00:00:00.000Z";
  function seed(title: string, creator: string, participants: string[], updated = stamp) {
    const session: ScopedSession = {
      id: randomUUID(), version: 1, creator, participants, created: stamp, updated, title, objective: "Synthetic objective",
      components: ["module:production"], writable: ["module:production"], status: "active",
      decisions: [], findings: [], notes: [], linkedGoals: [], budget: { modelCalls: 0 },
      pinned: { schemaVersion: 1, repository: null, registry: 1, components: ["module:production"],
        decisions: [], findings: [], evidence: [], constraints: [], verification: [] },
    };
    store.saveSession(session);
    return session;
  }
  const unauthorized = Array.from({ length: 24 }, () => seed("Hidden test", unrelated, [], "2026-12-11T00:00:00.000Z"));
  const owned = Array.from({ length: 22 }, (_, index) => seed(`Fixture ${index}`, owner, []));
  const shared = seed("Shared fixture", unrelated, [owner]);
  const context = { store, goals, owner, home };
  const tools = hostedHqChatGptTools;
  assert.deepEqual(Object.keys(tools).sort(), ["list_sessions", "read_goal", "read_session"]);
  const first = tools.list_sessions.run({}, context);
  const second = tools.list_sessions.run({ cursor: first.next }, context);
  assert.equal(first.sessions.length, 20);
  assert.deepEqual(new Set([...first.sessions, ...second.sessions].map(item => item.id)), new Set([...owned, shared].map(s => s.id)));
  assert.equal(second.sessions.length, 3);
  assert.equal(second.next, null);
  assert.deepEqual(tools.list_sessions.run({ query:"Shared" }, context).sessions.map(s => s.id), [shared.id]);
  assert.throws(() => tools.read_session.run({ session: unauthorized[0].id }, context), /not_found/);
  const visible = tools.read_session.run({ session: shared.id }, context);
  assert.equal(visible.session.id, shared.id);
  assert.equal(Object.hasOwn(visible.session, "writable"), false);
  assert.equal(Object.hasOwn(visible.session, "participants"), false);
});
