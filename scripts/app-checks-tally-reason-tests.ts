/** Why TallyPrime is unavailable: said in shop words, in India time, and only when it is known. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tallyReason, whenSeen, type TallyConnectionFacts } from "@/lib/app-checks/tally-reason";
import { MemoryBridgeStore } from "@/lib/bridge/store";
import { AuthError } from "@/lib/server/auth";
import { assertBranchVisible, readTallyReason } from "@/lib/server/checks/tally-reason";

const now = "2026-12-25T05:00:00.000Z"; // 10:30 am in India
const facts = (lastSeenAt: string | null, over: Partial<TallyConnectionFacts> = {}, revoked = false): TallyConnectionFacts =>
  ({ id: "c1", status: "connected", lastSyncAt: "2026-12-24T12:00:00Z", lastErrorCode: null, device: { id: "d1", lastSeenAt, revoked }, ...over });

test("a silent computer is not answering, with the time it was last seen", () => {
  assert.deepEqual(tallyReason(facts("2026-12-24T12:40:00.123456+00:00"), now), {
    title: "The shop computer is not answering", message: "Last seen yesterday at 6:10 pm. Check it is on and Threadflo Bridge is running.",
  });
  assert.match(tallyReason(facts("2026-12-25T04:30:00Z"), now)!.message, /^Last seen today at 10:00 am\./);
  assert.doesNotMatch(tallyReason(facts("2026-12-20T04:30:00Z"), now)!.title, /\boff\b/);
});

test("days follow India time, not UTC", () => {
  assert.equal(whenSeen("2026-12-24T18:45:00Z", now), "today at 12:15 am");
  assert.equal(whenSeen("2026-12-24T18:15:00Z", now), "yesterday at 11:45 pm");
  assert.equal(whenSeen("2026-11-30T06:00:00Z", now), "on 30 Nov at 11:30 am");
  assert.equal(whenSeen("2026-09-05T06:00:00Z", now), "on 5 Sep at 11:30 am");
  assert.equal(whenSeen("2025-12-30T06:00:00Z", now), "on 30 Dec 2025 at 11:30 am");
});

test("a removed computer and one never seen have their own words", () => {
  assert.equal(tallyReason(facts("2026-12-24T12:40:00Z", {}, true), now)?.title, "This computer was removed");
  assert.equal(tallyReason(facts(null), now)?.title, "The shop computer has not connected yet");
});

test("a short silence, an unreadable time or a time ahead of now keeps today's sentence", () => {
  for (const at of ["2026-12-25T04:55:00Z", "garbage", "2026-12-26T05:00:00Z"]) assert.equal(tallyReason(facts(at), now), null);
});

test("what TallyPrime last replied is already on the screen, so it is not said again", () => {
  for (const code of ["tally_not_running", "tally_company_closed", "tally_company_mismatch", "strange_code"]) {
    const failed = { status: "needs_attention", lastErrorCode: code };
    assert.equal(tallyReason(facts("2026-12-25T04:55:00Z", failed), now), null);
    const silent = tallyReason(facts("2026-12-24T12:40:00Z", failed), now);
    assert.equal(silent?.title, "The shop computer is not answering");
    assert.doesNotMatch(JSON.stringify(silent), /_|tally/i);
  }
  const screen = readFileSync("components/threadflo/TallyConnection.tsx", "utf8");
  assert.match(screen, /offline \? entity : undefined/);
  assert.match(screen, /Open TallyPrime on the paired computer\. Bridge reconnects/);
});

const C = "11111111-1111-4111-8111-111111111111", D = "22222222-2222-4222-8222-222222222222";
async function store(connection: Record<string, unknown> = {}, seen: string | null = "2026-12-24T12:40:00Z") {
  const memory = new MemoryBridgeStore();
  await memory.insert("bridge_devices", { id: D, business_id: "b1", name: "Billing", last_seen_at: seen });
  await memory.insert("erp_connections", { id: C, business_id: "b1", provider: "tally", display_name: "TallyPrime", status: "connected", connection_mode: "bridge_local_http", device_id: D, ...connection });
  return memory;
}
const refused = (status: number) => (error: unknown) => error instanceof AuthError && error.status === status;

test("the reader answers only for this business's own connection while it is unavailable", async () => {
  const at = Date.parse(now);
  assert.equal((await readTallyReason(await store(), "b1", C, at))?.title, "The shop computer is not answering");
  await assert.rejects(readTallyReason(await store(), "b2", C, at), refused(404));
  await assert.rejects(readTallyReason(await store({ provider: "zoho_books" }), "b1", C, at), refused(404));
  await assert.rejects(readTallyReason(await store(), "b1", "x", at), refused(400));
  assert.equal(await readTallyReason(await store({}, "2026-12-25T04:59:30Z"), "b1", C, at), null);
  assert.equal(await readTallyReason(await store({ status: "pending_setup" }), "b1", C, at), null);
  assert.equal(await readTallyReason(await store({ device_id: null }), "b1", C, at), null);
});

test("a branch outside the business, or one the person may not view, is refused", () => {
  const grant = (view: boolean) => [{ company_entity_id: C, permissions: { view } }];
  assert.doesNotThrow(() => assertBranchVisible(C, { groupEntities: [C], grants: [] }));
  assert.doesNotThrow(() => assertBranchVisible(C, { groupEntities: [C], grants: grant(true) }));
  assert.throws(() => assertBranchVisible(C, { groupEntities: [C], grants: grant(false) }), refused(403));
  assert.throws(() => assertBranchVisible(D, { groupEntities: [C], grants: [] }), refused(403));
});

test("the reader never writes, and the words are plain", () => {
  assert.doesNotMatch(readFileSync("lib/server/checks/tally-reason.ts", "utf8"), /\.(insert|update|upsert|remove|delete|rpc)\(/);
  for (const seen of [null, "2026-12-24T12:40:00Z"]) for (const revoked of [true, false])
    assert.doesNotMatch(JSON.stringify(tallyReason(facts(seen, {}, revoked), now)), /\b(agent|AI|engine|insight|heartbeat|queue)\b|—/i);
});
