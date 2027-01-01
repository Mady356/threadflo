// Tests of HQ Pilots (docs/architecture/hq-pilots.md): the pure rules. Storage is tested in hq-pilots-db-tests.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateSnapshot } from "../lib/intelligence/pilot-pulse/snapshot";
import type { PulseRow, SignalName } from "../lib/intelligence/pilot-pulse/types";
import { improvements, linkOf, noted, NOT_SENT, pilotsView, QUIET_DAYS, readShop, receive, scoped, without, type Counts } from "../lib/hq-pilots/rules";
import { sampleCounts, sampleShops, sampleView } from "../lib/hq-pilots/sample";
import { daysBetween, dayWords, emptyLink, improveTopic, indiaDay, linkProblem, PilotsError, pilotMessages, shortDay, timeWords, type Shop, type Tile } from "../lib/hq-pilots/view";
import { PILOT_SIGNALS } from "../lib/pilot-health/signals";

const refused = (run: () => unknown, code: string) => assert.throws(run, (error: unknown) => error instanceof PilotsError && error.code === code, code);
// Noon in India on Sunday 20 December 2026.
const NOW = "2026-12-20T06:30:00.000Z", TODAY = "2026-12-20";
const FIRST = "5a3d0000-0000-4000-8000-000000000001", SECOND = "5a3d0000-0000-4000-8000-000000000002", THIRD = "5a3d0000-0000-4000-8000-000000000003";
const OTHER = "5a3d0000-0000-4000-8000-000000000004";
const ago = (days: number) => indiaDay(Date.parse(NOW) - days * 86_400_000);
const live = linkOf({ keyMadeAt: "2026-12-10T06:30:00.000Z", askedAt: "2026-12-20T06:05:00.000Z", reportedAt: "2026-12-20T06:05:00.000Z", failedAt: null, failedCode: null }, NOW);
const shop = (business: string, name: string, more: Partial<Shop> = {}): Shop =>
  ({ id: business.replace(/0(?=.$)/, "a"), version: 1, name, business, kind: "real", startedOn: ago(10), agreedOn: ago(12), lastActiveOn: null, ...more });
/** The sample counts, as the app would have sent them, with rows added or a kind of record changed. */
function counts(change: (add: (name: SignalName, org: string | null, day: string | null, dims: Record<string, string>, n: Record<string, number | null>) => void, all: Counts) => void = () => undefined): Counts {
  const all = sampleCounts(NOW);
  change((name, org, day, dims, n) => { all.snapshot.signals[name]!.rows.push({ org, day, dims, n } as PulseRow); }, all);
  return all;
}
const page = (shops: Shop[], given: Counts | null, seen: Record<string, string> = {}) => pilotsView({ shops, counts: given, seen, link: live, now: NOW });
const lines = (tile: Tile) => ({ working: tile.working.map(item => `${item.title}: ${item.text}`), failing: tile.failing.map(item => `${item.title}: ${item.text}`), hard: tile.hard.map(item => `${item.title}: ${item.text}`) });

test("a shop: what a founder typed is tidied, and anything odd is refused by name", () => {
  const fields = { name: "  Kavya   Handlooms ", business: " 5A3D0000-0000-4000-8000-000000000001 ", kind: "real", startedOn: "2026-12-14", agreedOn: "2026-12-12" };
  assert.deepEqual(readShop(fields, TODAY), { name: "Kavya Handlooms", business: FIRST, kind: "real", startedOn: "2026-12-14", agreedOn: "2026-12-12" });
  // The name is the one piece of free text that reaches a tile: one short line, and nothing that looks like a contact.
  for (const name of ["", "   ", "x".repeat(41), "call 98765 43210", "owner@example.test"]) refused(() => readShop({ ...fields, name }, TODAY), "invalid_name");
  for (const business of ["", "52degree", "5a3d0000-0000-4000-8000-00000000000", 7]) refused(() => readShop({ ...fields, business }, TODAY), "invalid_business");
  for (const kind of ["", "demo", undefined]) refused(() => readShop({ ...fields, kind }, TODAY), "invalid_command");
  // A pilot may be set to start later, but not a season away, and never on a day that does not exist.
  assert.equal(readShop({ ...fields, startedOn: "2027-01-05" }, TODAY).startedOn, "2027-01-05");
  for (const startedOn of ["", "14/12/2026", "2026-02-30", "2025-12-31", "2027-06-01"]) refused(() => readShop({ ...fields, startedOn }, TODAY), "invalid_started");
  // A shop in the pilot cannot be added without the day it agreed. Our own test business needs none, and keeps none.
  for (const agreedOn of ["", undefined]) refused(() => readShop({ ...fields, agreedOn }, TODAY), "agreement_needed");
  for (const agreedOn of ["soon", "2026-13-01", "2026-12-21"]) refused(() => readShop({ ...fields, agreedOn }, TODAY), "invalid_agreed");
  assert.equal(readShop({ ...fields, agreedOn: TODAY }, TODAY).agreedOn, TODAY);
  assert.deepEqual(readShop({ ...fields, kind: "test" }, TODAY), { name: "Kavya Handlooms", business: FIRST, kind: "test", startedOn: "2026-12-14", agreedOn: null });
  assert.equal(readShop({ ...fields, kind: "test", agreedOn: "" }, TODAY).agreedOn, null);
  // Every refusal has words for the founder.
  for (const code of ["invalid_name", "invalid_business", "invalid_command", "invalid_started", "agreement_needed", "invalid_agreed", "duplicate_shop", "too_many", "stale", "not_found", "pilots_unstored", "sample_only", "workspace_unavailable"])
    assert.ok(pilotMessages[code], code);
});

test("what the app sends: only counts about listed shops are kept, under no name of the app's", () => {
  const sent = { ...counts().snapshot, synthetic: false, note: "a note the app wrote" };
  sent.organisations = [...sent.organisations, { id: OTHER, label: "Another Shop", kind: "real" as const }].map(org => ({ ...org, label: org.id === FIRST ? "Kavya Handlooms" : org.label }));
  sent.signals = { ...sent.signals, purchase_receipts: { status: "ok", rows: [...sent.signals.purchase_receipts!.rows, { org: OTHER, day: ago(1), dims: { step: "posted" }, n: { purchases: 99 } }, { org: null, day: ago(1), dims: { step: "posted" }, n: { purchases: 77 } }] },
    // The two kinds the app does not read for the pilot are dropped even when they are sent.
    sign_ins: { status: "ok", rows: [{ org: FIRST, day: ago(0), dims: {}, n: { members: 3, signed_in: 3, never_signed_in: 0 } }] },
    health_unattributed: { status: "ok", rows: [{ org: null, day: null, dims: { record: "ops_events" }, n: { records: 4 } }] } };
  assert.ok(validateSnapshot(JSON.parse(JSON.stringify(sent))).ok, "the test's own snapshot is one Pilot Pulse accepts");
  const kept = receive(JSON.parse(JSON.stringify(sent)), { print_jobs: "db_57014" }, [FIRST, SECOND], NOW);
  assert.deepEqual(kept.unread, { print_jobs: "db_57014" });
  assert.deepEqual(kept.snapshot.organisations.map(org => [org.id, org.kind]), [[FIRST, "unknown"], [SECOND, "unknown"]]);
  const text = JSON.stringify(kept);
  for (const gone of ["Kavya Handlooms", "Another Shop", "a note the app wrote", OTHER, THIRD, "\"purchases\":99", "\"purchases\":77"]) assert.ok(!text.includes(gone), gone + " is not kept");
  assert.equal(kept.snapshot.synthetic, false);
  assert.equal("note" in kept.snapshot, false);
  for (const name of NOT_SENT) assert.deepEqual(kept.snapshot.signals[name], { status: "missing", rows: [] });
  for (const signal of Object.values(kept.snapshot.signals)) for (const row of signal!.rows) assert.ok(row.org === FIRST || row.org === SECOND);
  assert.ok(validateSnapshot(JSON.parse(JSON.stringify(kept.snapshot))).ok, "what HQ keeps is still a snapshot");
  // The app reads exactly the kinds HQ keeps.
  assert.deepEqual([...PILOT_SIGNALS].sort(), Object.keys(kept.snapshot.signals).filter(name => !NOT_SENT.includes(name as SignalName)).sort());
});

test("what the app sends: refused when it holds more than counts, or is not recent and real", () => {
  const good = () => JSON.parse(JSON.stringify({ ...counts().snapshot, synthetic: false }));
  const take = (change: (snapshot: ReturnType<typeof good>) => void, unread: unknown = {}) => { const snapshot = good(); change(snapshot); return () => receive(snapshot, unread, [FIRST, SECOND, THIRD], NOW); };
  assert.equal(take(() => undefined)().snapshot.organisations.length, 3);
  // Anything that is not an id, a day, a short code or a number.
  refused(take(s => { s.signals.print_jobs.rows[0].dims.reason = "The label printer ate my labels"; }), "snapshot_refused");
  refused(take(s => { s.signals.print_jobs.rows[0].customer = "Meera"; }), "snapshot_refused");
  refused(take(s => { s.signals.purchase_receipts.rows[0].n.purchases = "14"; }), "snapshot_refused");
  refused(take(s => { s.signals.purchase_receipts.rows[0].n.amount = 1200; }), "snapshot_refused");
  refused(take(s => { s.signals.customers = { status: "ok", rows: [] }; }), "snapshot_refused");
  refused(take(s => { s.bills = []; }), "snapshot_refused");
  for (const bad of [null, "counts", [], 7]) refused(() => receive(bad, {}, [FIRST], NOW), "snapshot_refused");
  // Invented counts, old counts, counts from the future and a window longer than five weeks.
  refused(take(s => { s.synthetic = true; }), "snapshot_refused");
  refused(take(s => { s.window.to = "2026-12-18T06:00:00.000Z"; s.generatedAt = "2026-12-18T06:00:00.000Z"; }), "snapshot_refused");
  refused(take(s => { s.window.to = "2026-12-20T07:00:00.000Z"; }), "snapshot_refused");
  refused(take(s => { s.window.from = "2026-11-01T00:00:00.000Z"; }), "snapshot_refused");
  refused(take(s => { s.generatedAt = "2026-12-18T06:00:00.000Z"; }), "snapshot_refused");
  // What it could not read: a known kind of record and a short code, nothing else.
  assert.deepEqual(take(() => undefined, null)().unread, {});
  assert.deepEqual(take(() => undefined, undefined)().unread, {});
  for (const unread of ["print_jobs", ["print_jobs"], { customers: "db_57014" }, { print_jobs: "Timed out reading Meera's bills" }, { print_jobs: 7 }]) refused(take(() => undefined, unread), "snapshot_refused");
});

test("three sample shops: each tile says what works, what does not and what people find hard", () => {
  const view = sampleView(NOW);
  assert.deepEqual([view.state, view.sample, view.link.state, view.window, view.unread], ["ready", true, "live", { from: "2026-12-14", to: "2026-12-20" }, []]);
  const [first, second, third] = view.tiles;
  assert.deepEqual([first.shop.name, first.day, first.lastActive, first.tag, first.state], ["First shop", "Day 12", "last active today", { text: "2 not working", tone: "warn" }, "ready"]);
  assert.deepEqual(lines(first), {
    working: ["Purchases: 14 saved this week", "Bill reading: 12 of 12 read, about 18 seconds each", "Sales: 22 confirmed this week"],
    failing: ["Shopify: The last read failed", "Label printing: 4 of 9 print jobs failed"],
    hard: ["Finishing a purchase: 6 drafts left for over 7 days"],
  });
  assert.deepEqual([first.unused, first.expected, first.notRecorded.map(item => item.title)], [["Production"], null, ["Correcting a read bill"]]);
  const printing = first.failing[1];
  assert.deepEqual(printing.rows, [{ label: "This week", value: "4 of 9 print jobs failed" }, { label: "First seen", value: "today" }, { label: "Last failed", value: "today" }, { label: "Last worked", value: "Thu 17 Dec" }]);
  assert.deepEqual([printing.breakdownTitle, printing.breakdown], ["What failed", [{ label: "The printer was off or not connected", value: "3 times · last today" }, { label: "Printing stopped part way", value: "once · last Fri 18 Dec" }]]);
  assert.deepEqual([printing.topic, printing.area, printing.areaName, printing.tag], ["printing", "workflow:bridge.printing", "Bridge label printing", "Printing"]);
  assert.deepEqual(first.failing[0].rows.at(-1), { label: "Last worked", value: "Fri 18 Dec" });

  assert.deepEqual([second.day, second.lastActive, second.tag], ["Day 9", "last active today", { text: "1 not working", tone: "warn" }]);
  assert.deepEqual(lines(second), {
    working: ["Sales: 31 confirmed this week", "Job work: 5 issued, 3 received"],
    failing: ["Entries waiting for the books: 3 blocked until a person looks"],
    // A search that finds nothing is hard, so "Product search" is not also listed as working.
    hard: ["Finding a product: 11 of 30 searches found nothing", "Finishing a purchase: 5 drafts left for over 7 days"],
  });
  assert.deepEqual([second.unused, second.notRecorded], [["Label printing"], []]);

  // Two purchases, then nothing for three days.
  assert.deepEqual([third.day, third.lastActive, third.tag], ["Day 5", "last active 3 days ago", { text: "Gone quiet", tone: "warn" }]);
  assert.deepEqual(lines(third), { working: ["Purchases: 2 saved this week"], failing: [], hard: ["Getting past the first purchase: No sale or job recorded yet"] });
  assert.deepEqual(third.unused, ["Bill reading", "Sales", "Production", "Label printing"]);

  // No word on the page came from the app: a business is shown under the founders' name for it, never its id.
  const text = JSON.stringify({ ...view, tiles: view.tiles.map(({ shop: _shop, ...tile }) => tile) });
  for (const id of [FIRST, SECOND, THIRD]) assert.ok(!text.includes(id));
});

test("worth improving: the same problem counted across shops, most shops first", () => {
  const view = sampleView(NOW);
  assert.deepEqual(view.improve.map(card => [card.title, card.summary, card.tag, card.column, card.shops.length]), [
    ["Finishing a purchase", "2 shops · 11 drafts left", "Purchase", "hard", 2],
    ["Label printing", "1 shop · 4 print jobs failed", "Printing", "failing", 1],
    ["Entries waiting for the books", "1 shop · 3 entries held up", "Books", "failing", 1],
    ["Shopify", "1 shop · the last read failed", "Connections", "failing", 1],
    ["Finding a product", "1 shop · 11 empty searches", "Product search", "hard", 1],
    ["The first days in the app", "1 shop · no sale or job recorded yet", "Getting started", "hard", 1],
  ]);
  // Every card is reachable from a tile, and every problem in a pilot shop is counted under exactly one card.
  const topics = new Set(view.improve.map(card => card.topic));
  for (const tile of view.tiles) for (const problem of [...tile.failing, ...tile.hard]) assert.ok(topics.has(improveTopic(problem.topic)), problem.topic);
  assert.equal(improveTopic("first-days:nothing"), "first-days");
  assert.equal(improveTopic("first-days:purchases"), "first-days");
  assert.equal(improveTopic("printing"), "printing");

  // Our own test business shows its problems on its tile, and is never counted as a shop.
  const shops = sampleShops(NOW).map((item, index) => index === 0 ? { ...item, kind: "test" as const, agreedOn: null } : item);
  const mixed = page(shops, sampleCounts(NOW));
  assert.deepEqual(mixed.tiles[0].failing.map(item => item.title), ["Shopify", "Label printing"]);
  assert.deepEqual(mixed.improve.map(card => [card.title, card.summary]), [
    // With one shop each: what fails first, then the larger count.
    ["Entries waiting for the books", "1 shop · 3 entries held up"], ["Finding a product", "1 shop · 11 empty searches"], ["Finishing a purchase", "1 shop · 5 drafts left"],
    ["The first days in the app", "1 shop · no sale or job recorded yet"]]);
  assert.deepEqual(improvements([]), []);
});

test("a shop's own past: when a problem was first seen, and a quiet week", () => {
  const shops = sampleShops(NOW), given = sampleCounts(NOW), found = noted(given.snapshot, shops);
  // What HQ notes after each report: each problem by its fingerprint, and the last day each shop recorded anything.
  assert.ok(found.problems.length >= 5);
  for (const item of found.problems) { assert.match(item.fingerprint, /^[0-9a-f]{16}$/); assert.ok([FIRST, SECOND, THIRD].includes(item.business)); }
  assert.deepEqual(found.active.sort((a, b) => a.business.localeCompare(b.business)), [{ business: FIRST, day: ago(0) }, { business: SECOND, day: ago(0) }, { business: THIRD, day: ago(3) }]);
  // Seen five days ago: the tile says so.
  const seen = Object.fromEntries(found.problems.map(item => [item.fingerprint, "2026-12-15T05:00:00.000Z"]));
  const first = page(shops, given, seen).tiles[0];
  assert.deepEqual(first.failing[1].rows[1], { label: "First seen", value: "Tue 15 Dec" });
  // The last active day HQ kept outlives a week with nothing in it.
  const silent = counts((_add, all) => { for (const signal of Object.values(all.snapshot.signals)) signal!.rows = signal!.rows.filter(row => row.org !== THIRD || signal === all.snapshot.signals.organisations || signal === all.snapshot.signals.milestones); });
  const quiet = page(shops.map(item => item.business === THIRD ? { ...item, lastActiveOn: "2026-12-09" } : item), silent).tiles[2];
  assert.deepEqual([quiet.lastActive, quiet.tag.text, quiet.working], ["last active 11 days ago", "Gone quiet", []]);
  // A shop that started three days ago and has recorded nothing has not started; one that started yesterday is not yet quiet.
  const fresh = (started: number) => page([shop(OTHER, "New shop", { startedOn: ago(started) })], counts((add, all) => { all.snapshot.organisations.push({ id: OTHER, label: "x", kind: "unknown" }); add("organisations", OTHER, ago(30), {}, { created_in_window: 0, is_demo: 0, members: 1 }); })).tiles[0];
  assert.deepEqual([fresh(QUIET_DAYS - 1).tag.text, fresh(QUIET_DAYS - 1).lastActive, fresh(QUIET_DAYS - 1).hard.map(item => item.title)], ["Not started", "nothing recorded yet", ["Getting started"]]);
  assert.deepEqual([fresh(1).tag, fresh(1).hard], [{ text: "Nothing failed", tone: "ok" }, []]);
  assert.equal(fresh(-3).day, "Starts 23 Dec");
});

test("entries that wait for Tally are expected, and never counted as not working", () => {
  const tally = { provider: "tally_prime", category: "erp", direction: "push" };
  const given = counts(add => {
    add("sync_jobs", SECOND, ago(1), { ...tally, status: "failed", reason: "tally_not_running" }, { jobs: 4 });
    add("sync_jobs", SECOND, ago(0), { ...tally, status: "completed", reason: "none" }, { jobs: 21 });
  });
  const second = page(sampleShops(NOW), given).tiles[1];
  assert.equal(second.expected, "4 tries found Tally closed. Not counted as a failure: entries wait until Tally is open.");
  assert.deepEqual(second.failing.map(item => item.title), ["Entries waiting for the books"]);
  assert.equal(second.tag.text, "1 not working");
  // A real failure on the way to Tally is not working, with its reason in plain words and the day it last worked.
  const broken = counts(add => {
    add("sync_jobs", SECOND, ago(1), { ...tally, status: "failed", reason: "tally_company_mismatch" }, { jobs: 5 });
    add("sync_jobs", SECOND, ago(2), { ...tally, status: "completed", reason: "none" }, { jobs: 20 });
  });
  const entries = page(sampleShops(NOW), broken).tiles[1].failing.find(item => item.topic === "books:tally")!;
  assert.deepEqual([entries.title, entries.text, entries.breakdown, entries.rows.at(-1)], ["Entries to Tally", "5 of 25 failed", [{ label: "A different company was open in Tally", value: "5 times · last yesterday" }], { label: "Last worked", value: "Fri 18 Dec" }]);
  // With entries failing, "Entries to the books" is not also listed as working.
  assert.ok(!page(sampleShops(NOW), broken).tiles[1].working.some(item => item.key === "books"));
  assert.ok(page(sampleShops(NOW), given).tiles[1].working.every(item => item.key !== "books"), "a blocked queue also keeps it out of Working");
});

test("a shop with no counts waits, and one the app does not know says so", () => {
  const shops = [...sampleShops(NOW), shop(OTHER, "Fourth shop")];
  // Listed after the app's last run: no counts about it yet.
  const late = page(shops, sampleCounts(NOW)).tiles[3];
  assert.deepEqual([late.state, late.tag, late.working, late.failing, late.hard, late.unused], ["waiting", { text: "Counts arrive within the hour", tone: "muted" }, [], [], [], []]);
  // The app read it and has no business with that id.
  const unknown = page(shops, counts((_add, all) => { all.snapshot.organisations.push({ id: OTHER, label: "x", kind: "unknown" }); })).tiles[3];
  assert.deepEqual([unknown.state, unknown.tag], ["unknown", { text: "ID not found", tone: "warn" }]);
  // Nothing has ever arrived: every tile waits, nothing is worth improving, and the page has no window to name.
  const never = pilotsView({ shops, counts: null, seen: {}, link: emptyLink, now: NOW });
  assert.deepEqual([never.tiles.map(tile => tile.state), never.tiles[0].tag, never.improve, never.window, never.readAt], [["waiting", "waiting", "waiting", "waiting"], { text: "Waiting for counts", tone: "muted" }, [], null, null]);
  // A waiting shop is not counted under "Worth improving", and neither is one whose id is wrong.
  assert.equal(page(shops, sampleCounts(NOW)).improve[0].summary, "2 shops · 11 drafts left");
});

test("what the app could not read is said, and never shown as zero", () => {
  const given = counts((_add, all) => { all.snapshot.signals.print_jobs = { status: "missing", rows: [] }; all.snapshot.signals.search_results!.status = "truncated"; all.unread = { print_jobs: "db_57014" }; });
  const view = page(sampleShops(NOW), given);
  assert.deepEqual(view.unread, [{ label: "product searches", value: "Too many rows, so its counts are a lower bound" }, { label: "print jobs", value: "The read took too long and was stopped" }]);
  // Printing is neither "working" nor "not working" on the tile, and it is not called unused: the first times still say it was used.
  const first = view.tiles[0];
  assert.ok(![...first.working.map(item => item.title), ...first.failing.map(item => item.title), ...first.unused].includes("Label printing"));
  assert.equal(first.tag.text, "1 not working");
  const codes = (unread: Record<string, string>) => page(sampleShops(NOW), counts((_add, all) => { for (const name of Object.keys(unread)) all.snapshot.signals[name as SignalName] = { status: "missing", rows: [] }; all.unread = unread; })).unread.map(line => line.value);
  assert.deepEqual(codes({ print_jobs: "rows_function_missing", connections: "db_42501", job_work: "db_42p01", milestones: "db_xx000", stuck_work: "rows_unreadable" }).sort(), [
    "Could not be read (database code xx000)", "Could not be read (rows_unreadable)", "The app’s database does not have the counting function yet", "The app’s database is missing a table or column it needs", "The app’s server login may not read it"].sort());
  // Without the first times, nothing is called unused and the first days are not judged.
  const blind = page(sampleShops(NOW), counts((_add, all) => { all.snapshot.signals.milestones = { status: "missing", rows: [] }; all.unread = { milestones: "db_57014" }; })).tiles[2];
  assert.deepEqual([blind.unused, blind.hard], [[], []]);
});

test("the link to the app: each state, from the times HQ kept", () => {
  const at = (minutes: number) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
  const row = { keyMadeAt: at(5000), askedAt: null, reportedAt: null, failedAt: null, failedCode: null };
  assert.deepEqual(linkOf(null, NOW), emptyLink);
  assert.equal(linkOf({ ...row, keyMadeAt: null }, NOW).state, "no_key");
  assert.equal(linkOf(row, NOW).state, "never");
  assert.equal(linkOf({ ...row, askedAt: at(20) }, NOW).state, "asked");
  assert.equal(linkOf({ ...row, askedAt: at(20), reportedAt: at(20) }, NOW).state, "live");
  assert.equal(linkOf({ ...row, askedAt: at(179), reportedAt: at(179) }, NOW).state, "live");
  assert.equal(linkOf({ ...row, askedAt: at(181), reportedAt: at(181) }, NOW).state, "late");
  // A failure after the last counts is failing. Counts after a failure clear it.
  const failing = linkOf({ ...row, askedAt: at(20), reportedAt: at(80), failedAt: at(20), failedCode: "rows_function_missing" }, NOW);
  assert.deepEqual([failing.state, failing.problem], ["failing", linkProblem("rows_function_missing")]);
  assert.match(failing.problem!, /20270101200000_pilot_pulse_rows\.sql/);
  assert.deepEqual([linkOf({ ...row, reportedAt: at(20), failedAt: at(80), failedCode: "hq_401" }, NOW).state, linkOf({ ...row, reportedAt: at(20), failedAt: at(80), failedCode: "hq_401" }, NOW).problem], ["live", null]);
  assert.equal(linkOf({ ...row, failedAt: at(20), failedCode: null }, NOW).problem, "The app reported a problem (unknown).");
  assert.equal(linkProblem("db_57014"), "The app reported a problem (db 57014).");
  assert.equal(linkProblem(null), null);
});

test("taking a shop off the page takes its counts out", () => {
  const given = sampleCounts(NOW).snapshot, left = without(given, FIRST);
  assert.ok(!JSON.stringify(left).includes(FIRST));
  assert.deepEqual(left.organisations.map(org => org.id), [SECOND, THIRD]);
  assert.ok(JSON.stringify(given).includes(FIRST), "the counts it was given are not changed");
  // The page reads only the listed shops, whatever is stored.
  const one = scoped(given, [sampleShops(NOW)[1]]);
  assert.deepEqual(one.organisations, [{ id: SECOND, label: "Second shop", kind: "real" }]);
  for (const signal of Object.values(one.signals)) for (const row of signal!.rows) assert.equal(row.org, SECOND);
});

test("days and times are said in India's", () => {
  // 18:31 UTC is already the next day in India.
  assert.equal(indiaDay("2026-12-19T18:29:59.000Z"), "2026-12-19");
  assert.equal(indiaDay("2026-12-19T18:30:00.000Z"), "2026-12-20");
  assert.equal(daysBetween("2026-12-31", "2027-01-02"), 2);
  assert.deepEqual([dayWords(TODAY, TODAY), dayWords("2026-12-19", TODAY), dayWords("2026-12-14", TODAY)], ["today", "yesterday", "Mon 14 Dec"]);
  assert.deepEqual([shortDay("2026-12-05", TODAY), shortDay("2026-01-05", TODAY)], ["5 Dec", "5 Jan 2026"]);
  assert.deepEqual([timeWords("2026-12-20T04:35:00.000Z", NOW), timeWords("2026-12-19T11:00:00.000Z", NOW), timeWords("2026-12-14T18:45:00.000Z", NOW)], ["10:05 am today", "4:30 pm yesterday", "12:15 am on Tue 15 Dec"]);
});
