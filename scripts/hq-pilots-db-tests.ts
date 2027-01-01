// Tests of HQ Pilots storage (supabase/hq/025_pilots.sql, docs/architecture/hq-pilots.md) on real Postgres, as HQ's own
// login. The rules are tested in hq-pilots-tests.ts. Needs the throwaway database of npm run test:hq-worker.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { sampleCounts } from "../lib/hq-pilots/sample";
import { pilotsPage } from "../lib/hq-pilots/service";
import { appKey, forgetPilotsStored, handleReport, linkRow, makeKey, pilotShops, removeShop, saveShop, storedCounts } from "../lib/hq-pilots/store";
import { indiaDay, linkProblem } from "../lib/hq-pilots/view";

const code = (name: string) => ({ code: name });
const TABLES = ["pilot_shops", "pilot_link", "pilot_counts", "pilot_problems"];
const FIRST = "5a3d0000-0000-4000-8000-000000000001", SECOND = "5a3d0000-0000-4000-8000-000000000002", THIRD = "5a3d0000-0000-4000-8000-000000000003";
const STRANGER = "5a3d0000-0000-4000-8000-000000000009";
// Noon in India on Sunday 20 December 2026, and times after it.
const NOW = "2026-12-20T06:30:00.000Z", later = (hours: number) => new Date(Date.parse(NOW) + hours * 3_600_000).toISOString();
/** What the app would send at that time: the sample counts, marked as real ones. */
const sent = (at: string) => ({ ...sampleCounts(at).snapshot, synthetic: false });

test("Pilots: shops, the app's key and its counts, on real Postgres as HQ's own login", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET;
  assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 };
  const admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 4 });
  t.after(async () => { await app.end(); await admin.end(); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  if (!(await admin.query("SELECT to_regnamespace('threadflo_hq') AS found")).rows[0].found) {
    await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
    for (const name of (await readdir(new URL("../supabase/hq/", import.meta.url))).filter(file => /^\d{3}_.*\.sql$/.test(file)).sort()) {
      await sql(name);
      if (name.startsWith("001")) await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime");
    }
  }
  const mady = randomUUID(), advik = randomUUID();
  const one = async (text: string, values: unknown[] = []) => (await admin.query(text, values)).rows[0];

  // ---------------------------------------------------------------- Before the migration
  await admin.query("DROP TABLE IF EXISTS " + TABLES.map(name => "threadflo_hq." + name).join(", ")); forgetPilotsStored();
  assert.equal((await pilotsPage(app, NOW)).state, "unstored");
  assert.equal((await pilotsPage(null, NOW)).state, "unavailable");
  const fields = { name: "First shop", business: FIRST, kind: "real", startedOn: "2026-12-09", agreedOn: "2026-12-07" };
  await assert.rejects(saveShop(app, mady, fields, NOW), code("pilots_unstored"));
  await assert.rejects(removeShop(app, mady, { id: randomUUID() }), code("pilots_unstored"));
  await assert.rejects(makeKey(app, mady), code("pilots_unstored"));
  assert.equal(await appKey(app, "Bearer tfpl_" + "a".repeat(43)), false);
  // Safe to run again, and closed to every login but HQ's own.
  await sql("025_pilots.sql"); await sql("025_pilots.sql"); forgetPilotsStored();
  for (const role of ["anon", "authenticated", "service_role"]) for (const table of TABLES)
    assert.equal((await one("SELECT has_table_privilege($1, $2, 'select') AS may", [role, "threadflo_hq." + table])).may, false);
  for (const table of TABLES) assert.equal((await one("SELECT relrowsecurity FROM pg_class WHERE oid = $1::regclass", ["threadflo_hq." + table])).relrowsecurity, true);
  let view = await pilotsPage(app, NOW);
  assert.deepEqual([view.state, view.sample, view.tiles, view.improve, view.link.state, view.window], ["ready", false, [], [], "no_key", null]);

  // ---------------------------------------------------------------- The key
  const { key: old } = await makeKey(app, mady);
  assert.match(old, /^tfpl_[A-Za-z0-9_-]{43}$/);
  assert.equal(await appKey(app, "Bearer " + old), true);
  for (const wrong of [null, "", old, "Bearer ", "Bearer tfpl_" + "a".repeat(43), "Basic " + old, "Bearer " + old + "x", "bearer " + old]) assert.equal(await appKey(app, wrong), false, String(wrong));
  // HQ keeps what it needs to recognise the key, and not the key.
  const kept = JSON.stringify((await admin.query("SELECT * FROM threadflo_hq.pilot_link")).rows);
  assert.ok(!kept.includes(old) && !kept.includes(old.slice(5)));
  assert.match((await one("SELECT key_hash FROM threadflo_hq.pilot_link")).key_hash, /^[0-9a-f]{64}$/);
  assert.equal((await pilotsPage(app, NOW)).link.state, "never");
  // A new key replaces the old one at once.
  const { key } = await makeKey(app, advik);
  assert.notEqual(key, old);
  assert.deepEqual([await appKey(app, "Bearer " + old), await appKey(app, "Bearer " + key)], [false, true]);
  assert.equal((await one("SELECT count(*)::int AS n FROM threadflo_hq.pilot_link")).n, 1);

  // ---------------------------------------------------------------- The shops
  // With no shop listed the app is told so, and HQ notes that it asked.
  assert.deepEqual(await handleReport(app, { action: "shops" }, NOW), { shops: [] });
  assert.equal((await linkRow(app))!.askedAt, NOW);
  assert.equal((await pilotsPage(app, NOW)).link.state, "asked");
  const first = await saveShop(app, mady, fields, NOW);
  await saveShop(app, advik, { name: "Second shop", business: SECOND, kind: "real", startedOn: "2026-12-12", agreedOn: "2026-12-10" }, NOW);
  const third = await saveShop(app, advik, { name: "Third shop", business: THIRD, kind: "real", startedOn: "2026-12-16", agreedOn: "2026-12-14" }, NOW);
  // One tile per business. A shop in the pilot needs the day it agreed: the rules say so, and so does the database.
  await assert.rejects(saveShop(app, mady, { ...fields, name: "Twin" }, NOW), code("duplicate_shop"));
  await assert.rejects(saveShop(app, mady, { ...fields, business: STRANGER, agreedOn: "" }, NOW), code("agreement_needed"));
  await assert.rejects(app.query("INSERT INTO threadflo_hq.pilot_shops (id, created_by, updated_by, name, business_id, kind, started_on) VALUES ($1, $2, $2, 'No yes', $3, 'real', '2026-12-09')", [randomUUID(), mady, STRANGER]), code("23514"));
  assert.deepEqual((await pilotShops(app)).map(item => [item.name, item.business, item.kind, item.startedOn, item.agreedOn, item.version, item.lastActiveOn]), [
    ["First shop", FIRST, "real", "2026-12-09", "2026-12-07", 1, null], ["Second shop", SECOND, "real", "2026-12-12", "2026-12-10", 1, null], ["Third shop", THIRD, "real", "2026-12-16", "2026-12-14", 1, null]]);
  // An edit carries the version it was made from. The second founder's stale edit is refused, not written over the first.
  await saveShop(app, advik, { ...fields, id: first.id, version: 1, name: "First shop, Jaipur" }, NOW);
  await assert.rejects(saveShop(app, mady, { ...fields, id: first.id, version: 1, name: "Something else" }, NOW), code("stale"));
  await assert.rejects(saveShop(app, mady, { ...fields, id: first.id }, NOW), code("invalid_command"));
  await assert.rejects(saveShop(app, mady, { ...fields, id: randomUUID(), version: 1 }, NOW), code("not_found"));
  await assert.rejects(saveShop(app, mady, { ...fields, id: "first", version: 1 }, NOW), code("invalid_command"));
  await assert.rejects(saveShop(app, mady, { ...fields, id: third.id, version: 1 }, NOW), code("duplicate_shop"));
  await saveShop(app, mady, { ...fields, id: first.id, version: 2 }, NOW);
  assert.deepEqual((await pilotShops(app)).map(item => [item.name, item.version])[0], ["First shop", 3]);
  // HQ's own login can hide a shop and can never really delete one, or change who added it.
  await assert.rejects(app.query("DELETE FROM threadflo_hq.pilot_shops"), code("42501"));
  await assert.rejects(app.query("UPDATE threadflo_hq.pilot_shops SET created_by = $1", [advik]), code("42501"));
  await assert.rejects(app.query("DELETE FROM threadflo_hq.pilot_link"), code("42501"));
  await assert.rejects(app.query("DELETE FROM threadflo_hq.pilot_counts"), code("42501"));

  // ---------------------------------------------------------------- What the app is told, and what it sends
  // The app learns which businesses to count, and nothing else about them.
  assert.deepEqual(await handleReport(app, { action: "shops" }, NOW), { shops: [FIRST, SECOND, THIRD] });
  view = await pilotsPage(app, NOW);
  assert.deepEqual(view.tiles.map(tile => [tile.state, tile.tag.text]), [["waiting", "Counts arrive within the hour"], ["waiting", "Counts arrive within the hour"], ["waiting", "Counts arrive within the hour"]]);
  // Counts arrive, with one business nobody listed among them.
  const first_counts = sent(NOW);
  first_counts.organisations.push({ id: STRANGER, label: "Shop a stranger", kind: "unknown" });
  first_counts.signals.purchase_receipts!.rows.push({ org: STRANGER, day: indiaDay(NOW), dims: { step: "posted" }, n: { purchases: 77 } });
  assert.deepEqual(await handleReport(app, { action: "snapshot", snapshot: first_counts, unread: {} }, NOW), { ok: true, shops: 3 });
  const stored = JSON.stringify((await storedCounts(app))!.snapshot);
  assert.ok(stored.includes(FIRST) && !stored.includes(STRANGER) && !stored.includes("Shop a stranger"));
  view = await pilotsPage(app, NOW);
  assert.deepEqual([view.link.state, view.link.reportedAt, view.readAt, view.window], ["live", NOW, first_counts.generatedAt, { from: "2026-12-14", to: "2026-12-20" }]);
  assert.deepEqual(view.tiles.map(tile => [tile.shop.name, tile.state, tile.tag.text, tile.lastActive]), [
    ["First shop", "ready", "2 not working", "last active today"], ["Second shop", "ready", "1 not working", "last active today"], ["Third shop", "ready", "Gone quiet", "last active 3 days ago"]]);
  assert.deepEqual(view.improve.map(card => card.summary)[0], "2 shops · 11 drafts left");
  // The last day each shop recorded anything is kept, without touching the version a founder's edit carries.
  assert.deepEqual((await pilotShops(app)).map(item => [item.lastActiveOn, item.version]), [["2026-12-20", 3], ["2026-12-20", 1], ["2026-12-17", 1]]);
  const problems = (await one("SELECT count(*)::int AS n, count(DISTINCT business_id)::int AS shops, min(first_seen) = max(first_seen) AND min(first_seen) = $1::timestamptz AS together FROM threadflo_hq.pilot_problems", [NOW]));
  // Six problems in two shops, all first seen now. The third shop has gone quiet, which is not something that failed.
  assert.deepEqual(problems, { n: 6, shops: 2, together: true });

  // The next day's counts replace them. A problem that is still there keeps the day it was first seen.
  await handleReport(app, { action: "snapshot", snapshot: sent(later(24)), unread: {} }, later(24));
  assert.equal((await one("SELECT count(*)::int AS n FROM threadflo_hq.pilot_counts")).n, 1);
  view = await pilotsPage(app, later(24));
  const printing = () => view.tiles[0].failing.find(item => item.topic === "printing")!;
  assert.deepEqual(printing().rows[1], { label: "First seen", value: "yesterday" });
  assert.equal((await pilotShops(app))[2].lastActiveOn, "2026-12-18");
  // Gone for more than two days and back: it counts as new.
  await handleReport(app, { action: "snapshot", snapshot: sent(later(24 * 5)), unread: {} }, later(24 * 5));
  view = await pilotsPage(app, later(24 * 5));
  assert.deepEqual(printing().rows[1], { label: "First seen", value: "today" });
  // Counts that stop arriving are shown as late, with the tiles still on the page.
  view = await pilotsPage(app, later(24 * 5 + 4));
  assert.deepEqual([view.link.state, view.tiles.length], ["late", 3]);

  // ---------------------------------------------------------------- What HQ refuses
  const at = later(24 * 5 + 1), before = JSON.stringify(await storedCounts(app));
  const named = sent(at);
  named.signals.print_jobs!.rows[0].dims.reason = "Meera says the printer ate her labels";
  await assert.rejects(handleReport(app, { action: "snapshot", snapshot: named, unread: {} }, at), code("snapshot_refused"));
  await assert.rejects(handleReport(app, { action: "snapshot", snapshot: { ...sent(at), synthetic: true }, unread: {} }, at), code("snapshot_refused"));
  await assert.rejects(handleReport(app, { action: "snapshot", snapshot: sent(at), unread: { print_jobs: "Timed out on Meera's bills" } }, at), code("snapshot_refused"));
  // The counts it had stay as they were, and the page says that HQ refused what the app sent.
  assert.equal(JSON.stringify(await storedCounts(app)), before);
  view = await pilotsPage(app, at);
  assert.deepEqual([view.link.state, view.link.problem, view.link.failedAt], ["failing", linkProblem("snapshot_refused"), at]);
  // The app says when it could not count at all: a short code, never a message.
  await handleReport(app, { action: "snapshot", snapshot: sent(later(24 * 5 + 2)), unread: { print_jobs: "db_57014" } }, later(24 * 5 + 2));
  view = await pilotsPage(app, later(24 * 5 + 2));
  assert.deepEqual([view.link.state, view.unread], ["live", []], "a kind of record the app named as unread but sent in full is not listed");
  assert.deepEqual(await handleReport(app, { action: "failed", reason: "rows_function_missing" }, later(24 * 5 + 3)), { ok: true });
  view = await pilotsPage(app, later(24 * 5 + 3));
  assert.deepEqual([view.link.state, view.link.problem], ["failing", linkProblem("rows_function_missing")]);
  for (const reason of ["The database said: relation \"customers\" does not exist", "", 7, undefined]) await assert.rejects(handleReport(app, { action: "failed", reason }, at), code("invalid_command"));
  for (const body of [null, "shops", [], { action: "delete" }, {}]) await assert.rejects(handleReport(app, body, at), code("invalid_command"));
  // The database holds the same line: a failure code is a short code.
  await assert.rejects(app.query("UPDATE threadflo_hq.pilot_link SET failed_code = 'Meera says hello'"), code("23514"));
  await assert.rejects(app.query("UPDATE threadflo_hq.pilot_counts SET unread = '[]'"), code("23514"));

  // ---------------------------------------------------------------- A shop leaves, or its id is corrected
  await handleReport(app, { action: "snapshot", snapshot: sent(later(24 * 6)), unread: {} }, later(24 * 6));
  assert.ok((await one("SELECT count(*)::int AS n FROM threadflo_hq.pilot_problems WHERE business_id = $1", [FIRST])).n >= 2);
  await removeShop(app, mady, { id: first.id });
  await assert.rejects(removeShop(app, mady, { id: first.id }), code("not_found"));
  await assert.rejects(removeShop(app, mady, { id: "first" }), code("invalid_command"));
  // Its row is kept, hidden. Every count about it is gone, and the app is no longer told to read it.
  assert.deepEqual(await one("SELECT deleted_by, deleted_at IS NOT NULL AS hidden FROM threadflo_hq.pilot_shops WHERE id = $1", [first.id]), { deleted_by: mady, hidden: true });
  assert.ok(!JSON.stringify(await storedCounts(app)).includes(FIRST));
  assert.equal((await one("SELECT count(*)::int AS n FROM threadflo_hq.pilot_problems WHERE business_id = $1", [FIRST])).n, 0);
  assert.deepEqual(await handleReport(app, { action: "shops" }, later(24 * 6)), { shops: [SECOND, THIRD] });
  view = await pilotsPage(app, later(24 * 6));
  assert.deepEqual([view.tiles.map(tile => tile.shop.name), view.improve.map(card => card.title).includes("Label printing")], [["Second shop", "Third shop"], false]);
  // The same business can be listed again later, as a new tile that waits for counts.
  const again = await saveShop(app, mady, { ...fields, name: "First shop, again" }, later(24 * 6));
  assert.notEqual(again.id, first.id);
  view = await pilotsPage(app, later(24 * 6));
  assert.deepEqual(view.tiles.find(tile => tile.shop.id === again.id)!.state, "waiting");
  // A corrected business id is another business: what was counted under the old one goes, and its last active day with it.
  assert.equal((await pilotShops(app)).find(item => item.business === SECOND)!.lastActiveOn, "2026-12-26");
  const second = (await pilotShops(app)).find(item => item.business === SECOND)!;
  await saveShop(app, mady, { id: second.id, version: second.version, name: "Second shop", business: STRANGER, kind: "real", startedOn: "2026-12-12", agreedOn: "2026-12-10" }, later(24 * 6));
  assert.ok(!JSON.stringify(await storedCounts(app)).includes(SECOND));
  assert.equal((await one("SELECT count(*)::int AS n FROM threadflo_hq.pilot_problems WHERE business_id = $1", [SECOND])).n, 0);
  assert.deepEqual((await pilotShops(app)).filter(item => item.id === second.id).map(item => [item.business, item.lastActiveOn, item.version]), [[STRANGER, null, 2]]);

  // ---------------------------------------------------------------- Limits
  // The page holds 40 shops, and what HQ notes about a problem is dropped a month after it was last seen.
  await admin.query(`INSERT INTO threadflo_hq.pilot_shops (id, created_by, updated_by, name, business_id, kind, started_on) SELECT gen_random_uuid(), $1, $1, 'Test ' || n, gen_random_uuid(), 'test', '2026-12-01' FROM generate_series(1, 37) AS n`, [mady]);
  assert.equal((await pilotShops(app)).length, 40);
  await assert.rejects(saveShop(app, mady, { name: "One more", business: randomUUID(), kind: "test", startedOn: "2026-12-01" }, later(24 * 6)), code("too_many"));
  assert.equal(((await handleReport(app, { action: "shops" }, later(24 * 6))).shops as string[]).length, 40);
  await admin.query("INSERT INTO threadflo_hq.pilot_problems (fingerprint, business_id, first_seen, last_seen) VALUES ('00000000000000aa', $1, $2::timestamptz - interval '60 days', $2::timestamptz - interval '31 days')", [THIRD, later(24 * 7)]);
  await handleReport(app, { action: "snapshot", snapshot: sent(later(24 * 7)), unread: {} }, later(24 * 7));
  assert.equal((await one("SELECT count(*)::int AS n FROM threadflo_hq.pilot_problems WHERE fingerprint = '00000000000000aa'")).n, 0);
  // Counts too large to keep are refused whole, and the page says so.
  const huge = sent(later(24 * 7 + 1));
  huge.signals.print_jobs = { status: "ok", rows: Array.from({ length: 19_000 }, (_, index) => ({ org: THIRD, day: "2026-12-2" + (index % 8), dims: { kind: "labels", status: "failed", reason: "printer_offline_" + index, outcome: "none" }, n: { jobs: 1, labels_asked: 1, labels_printed: 0 } })) };
  huge.signals.sync_jobs = { status: "ok", rows: Array.from({ length: 19_000 }, (_, index) => ({ org: THIRD, day: "2026-12-2" + (index % 8), dims: { provider: "tally_prime", category: "erp", direction: "push", status: "failed", reason: "tally_unexpected_" + index }, n: { jobs: 1 } })) };
  await assert.rejects(handleReport(app, { action: "snapshot", snapshot: huge, unread: {} }, later(24 * 7 + 1)), code("snapshot_too_large"));
  assert.equal((await pilotsPage(app, later(24 * 7 + 1))).link.problem, linkProblem("snapshot_too_large"));
});
