// Tests of pilot health, the app's side (docs/architecture/hq-pilots.md): the text of the database function, what is
// sent to HQ and what never is, the hourly timer, and which addresses are open. HQ's side is in hq-pilots-tests.ts, and
// the function is run on a real database in hq-agents/pilot-pulse-sql-db.test.ts.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { receive } from "../lib/hq-pilots/rules";
import { PilotsError } from "../lib/hq-pilots/view";
import { validateSnapshot } from "../lib/intelligence/pilot-pulse/snapshot";
import { PULSE_STATEMENTS } from "../lib/intelligence/pilot-pulse/snapshot.sql";
import { SIGNAL_NAMES, type PulseSnapshot, type SignalName } from "../lib/intelligence/pilot-pulse/types";
import { ROWS_FUNCTION, rowsFunctionSql } from "../lib/pilot-health/rows-sql";
import { errorCode, pilotLink, pilotWindow, sendPilotHealth, type ReadRows, type Rows } from "../lib/pilot-health/send";
import { MAX_BUSINESSES, NOT_READ, PILOT_SIGNALS, WINDOW_DAYS } from "../lib/pilot-health/signals";

const KEY = "tfpl_" + "k".repeat(43), REPORT = "https://hq.threadflo.in/api/internal/hq-pilots/report";
const FIRST = "5a3d0000-0000-4000-8000-000000000001", SECOND = "5a3d0000-0000-4000-8000-000000000002", STRANGER = "5a3d0000-0000-4000-8000-000000000009";
// Noon in India on Sunday 20 December 2026.
const NOW = Date.parse("2026-12-20T06:30:00.000Z");
const statement = (name: SignalName) => PULSE_STATEMENTS.find(item => item.name === name)!;

type Call = { url: string; method: string | undefined; redirect: string | undefined; headers: Record<string, string>; body: Record<string, unknown> };
type Answer = { status: number; body?: unknown } | Error;
/** HQ, as the app sees it: it records what it was sent and answers as told. */
function hq(answers: (body: Record<string, unknown>, call: number) => Answer) {
  const calls: Call[] = [];
  const send = (async (url: unknown, init: RequestInit = {}) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({ url: String(url), method: init.method, redirect: init.redirect, headers: init.headers as Record<string, string>, body });
    const answer = answers(body, calls.length);
    if (answer instanceof Error) throw answer;
    return new Response(answer.body === undefined ? "<html>Not HQ</html>" : JSON.stringify(answer.body), { status: answer.status });
  }) as typeof fetch;
  return { calls, send };
}
/** HQ with these shops listed, taking whatever it is sent. */
const listing = (shops: unknown[]) => hq(body => body.action === "shops" ? { status: 200, body: { shops } } : { status: 200, body: { ok: true } });
/** The app's database, as the sender sees it: one made-up row for each listed business and each kind of record. */
function database(answer: (signal: SignalName) => Rows | Error | null = () => null) {
  const reads: { signal: SignalName; from: string; to: string; businesses: string[] }[] = [];
  let open = 0, most = 0;
  const rows: ReadRows = async (signal, from, to, businesses) => {
    reads.push({ signal, from, to, businesses }); open += 1; most = Math.max(most, open);
    await new Promise(resolve => setTimeout(resolve, 2));
    open -= 1;
    const given = answer(signal);
    if (given instanceof Error) throw given;
    if (given !== null) return given;
    const { dims, measures } = statement(signal);
    return { rows: businesses.map(business_id => ({ business_id, day: "2026-12-19", ...Object.fromEntries(dims.map(dim => [dim, "ok"])), ...Object.fromEntries(measures.map(measure => [measure, 2])) })) };
  };
  return { reads, rows, most: () => most };
}
const run = (send: typeof fetch, rows: ReadRows, env: Record<string, string | undefined> = { THREADFLO_HQ_PILOT_KEY: KEY }) => sendPilotHealth({ env, send, rows, now: () => NOW });
const posted = (calls: Call[]) => calls.find(call => call.body.action === "snapshot")!.body as { snapshot: PulseSnapshot; unread: Record<string, string> };

test("the database function in the repository is the one the generator writes, and it only reads", () => {
  const folder = "supabase/migrations/";
  const files = readdirSync(folder).filter(name => name.endsWith(".sql") && readFileSync(folder + name, "utf8").includes(`function public.${ROWS_FUNCTION}(`)).sort();
  assert.ok(files.length, "no migration holds the function");
  const text = readFileSync(folder + files.at(-1)!, "utf8"), written = rowsFunctionSql();
  assert.equal(text, written, `${files.at(-1)} is not what lib/pilot-health/rows-sql.ts writes. Add a new migration with the generator's text.`);

  // One branch for each kind of record that is read, and none for the two that are not.
  assert.deepEqual([...written.matchAll(/^    when '([a-z_]+)' then$/gm)].map(match => match[1]), PILOT_SIGNALS);
  assert.equal(PILOT_SIGNALS.length, SIGNAL_NAMES.length - 2);
  assert.deepEqual(NOT_READ, ["health_unattributed", "sign_ins"]);
  for (const name of NOT_READ) assert.ok(!PILOT_SIGNALS.includes(name) && !written.includes(`'${name}'`), name);
  // Sign-ins are left out because that statement reads the sign-in table. No statement that is read goes near it.
  assert.ok(statement("sign_ins").sql.includes("auth.users"));
  assert.ok(!/\bauth\./.test(written) && PILOT_SIGNALS.every(name => !statement(name).tables.some(table => table.startsWith("auth."))));
  // Every branch keeps only the listed businesses, and keeps that statement's own row limit.
  assert.equal(written.split("where s.business_id = any(p_businesses) limit ").length - 1, PILOT_SIGNALS.length);
  for (const name of PILOT_SIGNALS) assert.ok(written.includes(`) s where s.business_id = any(p_businesses) limit ${statement(name).limit}\n`), name);
  // The window and the list are checked before anything is read.
  assert.ok(written.includes("p_to - p_from > interval '35 days'") && written.includes(`cardinality(p_businesses) not between 1 and ${MAX_BUSINESSES}`));
  assert.ok(written.includes("raise exception 'pilot_pulse_rows: unknown kind of record' using errcode = '22023'"));

  // It runs with the caller's own rights, and only the server's login may call it.
  assert.ok(written.includes("stable security invoker set search_path = public, pg_temp") && !/security\s+definer/i.test(written));
  const signature = `public.${ROWS_FUNCTION}(text, timestamptz, timestamptz, uuid[])`;
  assert.ok(written.includes(`revoke all on function ${signature} from public, anon, authenticated;`));
  assert.deepEqual([...written.matchAll(/^grant .*$/gm)].map(match => match[0]), [`grant execute on function ${signature} to service_role;`]);
  // Nothing in it writes: one function is made, and no table or row is.
  assert.equal(written.match(/\bcreate\b/gi)?.length, 1);
  assert.ok(!/\b(?:insert\s+into|delete\s+from|truncate|drop|alter)\b/i.test(written) && !/\bupdate\s+[a-z_.]+\s+set\b/i.test(written));
  assert.ok(written.startsWith("-- Pilot health") && written.includes("\nbegin;\n") && written.endsWith("\ncommit;\n"));
  // Each statement's two parameters became the function's own, so no numbered parameter is left.
  assert.ok(!/\$\d/.test(written) && written.split("$pilot$").length === 3);
});

test("the link is off until a real key is set, and the key only ever goes to an https address", () => {
  assert.equal(pilotLink({}), null);
  for (const key of ["", "tfpl_", "tfpl_" + "k".repeat(42), "tfpl_" + "k".repeat(44), "tfgm_" + "k".repeat(43), " " + KEY, KEY + "\n", "tfpl_" + "k".repeat(42) + "!"])
    assert.equal(pilotLink({ THREADFLO_HQ_PILOT_KEY: key }), null, JSON.stringify(key));
  assert.deepEqual(pilotLink({ THREADFLO_HQ_PILOT_KEY: KEY }), { key: KEY, url: REPORT });
  assert.deepEqual(pilotLink({ THREADFLO_HQ_PILOT_KEY: KEY, THREADFLO_HQ_PILOT_ORIGIN: "" }), { key: KEY, url: REPORT });
  assert.deepEqual(pilotLink({ THREADFLO_HQ_PILOT_KEY: KEY, THREADFLO_HQ_PILOT_ORIGIN: "https://hq-test.example.test" }), { key: KEY, url: "https://hq-test.example.test/api/internal/hq-pilots/report" });
  for (const origin of ["http://hq.threadflo.in", "https://hq.threadflo.in/", "https://hq.threadflo.in/elsewhere", "https://hq.threadflo.in:8443", "https://someone@hq.threadflo.in", "https://hq.threadflo.in?x=1",
    "https://localhost", "//hq.threadflo.in", "hq.threadflo.in", "https://HQ.threadflo.in", "https://hq.threadflo.in#x", "https://hq..threadflo.in"])
    assert.equal(pilotLink({ THREADFLO_HQ_PILOT_KEY: KEY, THREADFLO_HQ_PILOT_ORIGIN: origin }), null, origin);
});

test("the counts cover the last seven India days, today included", () => {
  assert.equal(WINDOW_DAYS, 7);
  // Noon on the 20th: from the start of the 14th in India, which is 18:30 on the 13th in UTC.
  assert.deepEqual(pilotWindow(NOW), { from: "2026-12-13T18:30:00.000Z", to: "2026-12-20T06:30:00.000Z" });
  // One minute either side of midnight in India.
  assert.deepEqual(pilotWindow(Date.parse("2026-12-19T18:29:00.000Z")), { from: "2026-12-12T18:30:00.000Z", to: "2026-12-19T18:29:00.000Z" });
  assert.deepEqual(pilotWindow(Date.parse("2026-12-19T18:31:00.000Z")), { from: "2026-12-13T18:30:00.000Z", to: "2026-12-19T18:31:00.000Z" });
  // Across a month and a year.
  assert.deepEqual(pilotWindow(Date.parse("2027-01-02T03:00:00.000Z")), { from: "2026-12-26T18:30:00.000Z", to: "2027-01-02T03:00:00.000Z" });
  for (let hour = 0; hour < 48; hour += 1) {
    const window = pilotWindow(NOW + hour * 3_600_000), length = Date.parse(window.to) - Date.parse(window.from);
    assert.ok(length >= (WINDOW_DAYS - 1) * 86_400_000 && length < WINDOW_DAYS * 86_400_000, String(hour));
  }
});

test("a database error becomes a short code, and its message is never read", () => {
  assert.equal(errorCode({ code: "PGRST202" }), "rows_function_missing");
  assert.equal(errorCode({ code: "42883" }), "rows_function_missing");
  assert.equal(errorCode({ code: "57014" }), "db_57014");
  assert.equal(errorCode({ code: "42501" }), "db_42501");
  assert.equal(errorCode({ code: "PGRST301" }), "db_pgrst301");
  const quoting = { code: "23505", message: "Key (name)=(Kavya Handlooms) already exists", details: "+91 98765 43210", hint: "kavya@example.test" };
  assert.equal(errorCode(quoting), "db_23505");
  for (const odd of [null, undefined, {}, { code: 57014 }, { code: "" }, { code: "a b" }, { code: "x'; drop table" }, { code: "toolongcode1" }, { message: "Kavya Handlooms" }])
    assert.equal(errorCode(odd as { code?: unknown }), "rows_unreadable", JSON.stringify(odd));
});

test("a run that cannot start reads nothing", async () => {
  // No key: HQ is not called and the database is not read.
  for (const env of [{}, { THREADFLO_HQ_PILOT_KEY: "tfpl_short" }, { THREADFLO_HQ_PILOT_KEY: KEY, THREADFLO_HQ_PILOT_ORIGIN: "http://hq.threadflo.in" }]) {
    const off = listing([FIRST]), data = database();
    assert.deepEqual(await run(off.send, data.rows, env), { state: "off" });
    assert.equal(off.calls.length + data.reads.length, 0);
  }
  // HQ cannot be reached, says no, or is not HQ at all.
  const cases: [Answer, string][] = [
    [new Error("connect ECONNREFUSED"), "hq_unreachable"],
    [{ status: 401, body: { error: "unauthorized" } }, "hq_unauthorized"],
    [{ status: 503, body: { error: "pilots_unstored" } }, "hq_pilots_unstored"],
    [{ status: 404, body: { error: "not_found" } }, "hq_not_found"],
    [{ status: 500 }, "hq_500"],
    [{ status: 403, body: { error: "Forbidden. Sign in <a href=x>here</a>" } }, "hq_403"],
    [{ status: 200 }, "hq_answer_unreadable"],
    [{ status: 200, body: { shops: "all" } }, "hq_answer_unreadable"],
    [{ status: 200, body: [FIRST] }, "hq_answer_unreadable"],
  ];
  for (const [answer, reason] of cases) {
    const away = hq(() => answer), data = database();
    assert.deepEqual(await run(away.send, data.rows), { state: "failed", reason }, reason);
    assert.equal(away.calls.length, 1); assert.deepEqual(away.calls[0].body, { action: "shops" }); assert.equal(data.reads.length, 0);
  }
  // No shop is listed, or nothing listed is a business id: nothing is read and nothing more is sent.
  for (const shops of [[], ["not-an-id", 7, null, FIRST.toUpperCase(), FIRST + " ", { id: FIRST }]]) {
    const empty = listing(shops), data = database();
    assert.deepEqual(await run(empty.send, data.rows), { state: "no_shops" });
    assert.equal(empty.calls.length, 1); assert.equal(data.reads.length, 0);
  }
});

test("one run: the app asks HQ which shops, counts only those, and sends counts and codes only", async () => {
  const told = listing([FIRST, SECOND, FIRST, "not-an-id", 7, null]);
  // The database answers with more than the statements declare, to show what is dropped on the way out.
  const data = database(signal => signal !== "sales_receipts" ? null : { rows: [
    { business_id: FIRST, day: "2026-12-19", mode: "Silk Saree, red", receipts: 3, customer_name: "Kavya Rao", phone: "+91 98765 43210", bill_amount: 48500, note: "call back about the blouse" },
    { business_id: STRANGER, day: "2026-12-19", mode: "upi", receipts: 9 },
    { business_id: "Kavya Handlooms", day: "2026-12-19" },
    "a line of text",
  ] });
  assert.deepEqual(await run(told.send, data.rows), { state: "sent", shops: 2, read: PILOT_SIGNALS.length, unread: 0 });

  // Two calls, both to HQ's one address, with the key in the header and never in the address or the body.
  assert.deepEqual(told.calls.map(call => call.body.action), ["shops", "snapshot"]);
  for (const call of told.calls) {
    assert.equal(call.url, REPORT); assert.equal(call.method, "POST"); assert.equal(call.redirect, "error");
    assert.deepEqual(call.headers, { authorization: "Bearer " + KEY, "content-type": "application/json" });
    assert.ok(!JSON.stringify(call.body).includes(KEY));
  }
  // Each kind of record is read once, for the listed businesses and this window, a few at a time.
  assert.deepEqual(data.reads.map(read => read.signal).sort(), [...PILOT_SIGNALS].sort());
  for (const read of data.reads) assert.deepEqual([read.from, read.to, read.businesses], ["2026-12-13T18:30:00.000Z", "2026-12-20T06:30:00.000Z", [FIRST, SECOND]], read.signal);
  assert.ok(data.most() > 1 && data.most() <= 4, "at most four reads at a time, was " + data.most());

  // What left the app is a valid snapshot of counts, with no name in it.
  const { snapshot, unread } = posted(told.calls), text = JSON.stringify(told.calls[1].body);
  assert.deepEqual(Object.keys(told.calls[1].body).sort(), ["action", "snapshot", "unread"]);
  assert.deepEqual(unread, {});
  const checked = validateSnapshot(snapshot);
  assert.ok(checked.ok, checked.ok ? "" : checked.errors.join("; "));
  assert.equal(snapshot.synthetic, false); assert.ok(!("note" in snapshot));
  assert.deepEqual([snapshot.generatedAt, snapshot.window.from, snapshot.window.to], ["2026-12-20T06:30:00.000Z", "2026-12-13T18:30:00.000Z", "2026-12-20T06:30:00.000Z"]);
  assert.deepEqual(snapshot.organisations.filter(org => org.id !== STRANGER), [{ id: FIRST, label: "Organisation 5a3d00", kind: "unknown" }, { id: SECOND, label: "Organisation 5a3d00", kind: "unknown" }]);
  for (const secret of ["Kavya", "Rao", "98765", "48500", "blouse", "Silk", "customer_name", "phone", "bill_amount", "a line of text"]) assert.ok(!text.includes(secret), secret);
  // A code that is not a short code is sent as "other", and the numbers are kept.
  assert.deepEqual(snapshot.signals.sales_receipts!.rows, [{ org: FIRST, day: "2026-12-19", dims: { mode: "other" }, n: { receipts: 3 } }, { org: STRANGER, day: "2026-12-19", dims: { mode: "upi" }, n: { receipts: 9 } }]);
  for (const name of NOT_READ) assert.deepEqual(snapshot.signals[name], { status: "missing", rows: [] });
  for (const name of PILOT_SIGNALS) assert.equal(snapshot.signals[name]!.status, "ok", name);

  // HQ takes exactly this, and drops the business that is not on its list.
  const kept = receive(snapshot, unread, [FIRST, SECOND], new Date(NOW + 4_000).toISOString());
  assert.deepEqual(kept.snapshot.organisations.map(org => org.id), [FIRST, SECOND]);
  assert.deepEqual(kept.snapshot.signals.sales_receipts!.rows.map(row => row.org), [FIRST]);
  assert.equal(kept.snapshot.signals.purchase_receipts!.rows.length, 2);
  assert.deepEqual(kept.unread, {});

  // No more than the page holds: the first forty listed are read.
  const many = Array.from({ length: MAX_BUSINESSES + 5 }, (_, index) => `5a3d0000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  const crowd = listing(many), wide = database();
  assert.deepEqual(await run(crowd.send, wide.rows), { state: "sent", shops: MAX_BUSINESSES, read: PILOT_SIGNALS.length, unread: 0 });
  assert.deepEqual(wide.reads[0].businesses, many.slice(0, MAX_BUSINESSES));
});

test("a kind of record that cannot be read is sent as unread, never as zero", async () => {
  const told = listing([FIRST]);
  const data = database(signal => signal === "sales_receipts" ? { code: "db_57014" } : signal === "print_jobs" ? new Error("relation print_jobs has a row for Kavya Handlooms") : signal === "purchase_receipts" ? { code: "Statement timeout for Kavya!" }
    : signal === "sync_jobs" ? ({ rows: "many" } as unknown as Rows) : signal === "job_work" ? (undefined as unknown as Rows) : null);
  assert.deepEqual(await run(told.send, data.rows), { state: "sent", shops: 1, read: PILOT_SIGNALS.length - 5, unread: 5 });
  const { snapshot, unread } = posted(told.calls);
  assert.deepEqual(unread, { sales_receipts: "db_57014", print_jobs: "rows_unreadable", purchase_receipts: "rows_unreadable", sync_jobs: "rows_unreadable", job_work: "rows_unreadable" });
  for (const name of Object.keys(unread) as SignalName[]) assert.deepEqual(snapshot.signals[name], { status: "missing", rows: [] }, name);
  assert.ok(!JSON.stringify(told.calls[1].body).includes("Kavya"));
  assert.deepEqual(receive(snapshot, unread, [FIRST], new Date(NOW).toISOString()).unread, unread);

  // Nothing could be read: HQ is told why, in one code, and no counts are sent.
  for (const [answer, reason] of [[{ code: "rows_function_missing" }, "rows_function_missing"], [{ code: "database_unavailable" }, "database_unavailable"], [new Error("down"), "rows_unreadable"]] as [Rows | Error, string][]) {
    const none = listing([FIRST]), broken = database(() => answer);
    assert.deepEqual(await run(none.send, broken.rows), { state: "failed", reason });
    assert.deepEqual(none.calls.map(call => call.body), [{ action: "shops" }, { action: "failed", reason }]);
  }
  const mixed = listing([FIRST]), uneven = database(signal => signal === "sales_receipts" ? { code: "db_57014" } : { code: "db_42501" });
  // A reader that throws before it starts is one unread kind of record too, not a crashed run.
  const early = listing([FIRST]), sudden: ReadRows = signal => { if (signal === "sales_orders") throw new Error("not async"); return Promise.resolve({ rows: [] }); };
  assert.deepEqual(await run(early.send, sudden), { state: "sent", shops: 1, read: PILOT_SIGNALS.length - 1, unread: 1 });
  assert.deepEqual(posted(early.calls).unread, { sales_orders: "rows_unreadable" });
  assert.deepEqual(await run(mixed.send, uneven.rows), { state: "failed", reason: "rows_unreadable" });
  assert.deepEqual(mixed.calls[1].body, { action: "failed", reason: "rows_unreadable" });

  // The server's own database login is not set here, so the real reader says so instead of throwing.
  const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    const real = listing([FIRST]);
    assert.deepEqual(await sendPilotHealth({ env: { THREADFLO_HQ_PILOT_KEY: KEY }, send: real.send, now: () => NOW }), { state: "failed", reason: "database_unavailable" });
    assert.deepEqual(real.calls[1].body, { action: "failed", reason: "database_unavailable" });
  } finally { if (saved !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = saved; }
});

test("when HQ does not take the counts the run says why, and never throws", async () => {
  const cases: [Answer, string][] = [
    [{ status: 400, body: { error: "snapshot_refused" } }, "hq_snapshot_refused"],
    [{ status: 413, body: { error: "snapshot_too_large" } }, "hq_snapshot_too_large"],
    [{ status: 401, body: { error: "unauthorized" } }, "hq_unauthorized"],
    [{ status: 400, body: { error: "Something went wrong <b>here</b>" } }, "hq_400"],
    [{ status: 502 }, "hq_502"],
    [{ status: 200 }, "hq_answer_unreadable"],
    [{ status: 200, body: { ok: "yes" } }, "hq_answer_unreadable"],
    [new Error("socket hang up"), "hq_unreachable"],
  ];
  for (const [answer, reason] of cases) {
    const fussy = hq(body => body.action === "shops" ? { status: 200, body: { shops: [FIRST] } } : answer), data = database();
    assert.deepEqual(await run(fussy.send, data.rows), { state: "failed", reason }, reason);
    assert.deepEqual(fussy.calls.map(call => call.body.action), ["shops", "snapshot"]);
  }
  // The result holds no count and no business id.
  const told = listing([FIRST, SECOND]), data = database();
  assert.ok(!JSON.stringify(await run(told.send, data.rows)).includes("5a3d"));
  // HQ refuses the two kinds of record the app never reads, even when they are sent: they come out empty.
  const { snapshot } = posted(told.calls);
  const forged = { ...snapshot, signals: { ...snapshot.signals, sign_ins: { status: "ok", rows: [{ org: FIRST, day: null, dims: {}, n: { members: 4, signed_in: 3, never_signed_in: 1 } }] } } };
  assert.ok(validateSnapshot(forged).ok);
  assert.deepEqual(receive(forged, {}, [FIRST, SECOND], new Date(NOW).toISOString()).snapshot.signals.sign_ins, { status: "missing", rows: [] });
  assert.throws(() => receive({ ...snapshot, note: "Kavya Rao called" , extra: 1 }, {}, [FIRST], new Date(NOW).toISOString()), (error: unknown) => error instanceof PilotsError && error.code === "snapshot_refused");
});

test("the timer's address answers only Vercel's timer, and says nothing about counts", async t => {
  const saved = { ...process.env };
  const logged: unknown[][] = [];
  t.mock.method(console, "error", (...line: unknown[]) => { logged.push(line); });
  try {
    const { GET } = await import("../app/api/pilot-health/send/route");
    const call = (authorization?: string) => GET(new Request("https://app.example.test/api/pilot-health/send", { headers: authorization === undefined ? {} : { authorization } }));
    // Without the setting nobody is the timer.
    delete process.env.CRON_SECRET; delete process.env.THREADFLO_HQ_PILOT_KEY;
    for (const sent of [undefined, "", "Bearer ", "Bearer undefined"]) assert.equal((await call(sent)).status, 401, String(sent));
    process.env.CRON_SECRET = "timer-secret-for-tests";
    for (const sent of [undefined, "", "Bearer ", "Bearer timer-secret-for-test", "Bearer timer-secret-for-tests2", "bearer timer-secret-for-tests", "timer-secret-for-tests", "Basic timer-secret-for-tests"]) {
      const response = await call(sent);
      assert.equal(response.status, 401, String(sent)); assert.deepEqual(await response.json(), { error: "Not allowed" });
    }
    // The timer itself, with no key set: nothing is done, and that is not a failure.
    const off = await call("Bearer timer-secret-for-tests");
    assert.equal(off.status, 200); assert.deepEqual(await off.json(), { state: "off" });
    // With a key, and HQ out of reach: the timer is told it failed, and the log holds the code only.
    process.env.THREADFLO_HQ_PILOT_KEY = KEY; delete process.env.THREADFLO_HQ_PILOT_ORIGIN;
    const asked: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: unknown) => { asked.push(String(url)); throw new Error("getaddrinfo ENOTFOUND hq.threadflo.in"); });
    const failed = await call("Bearer timer-secret-for-tests");
    assert.equal(failed.status, 503); assert.deepEqual(await failed.json(), { state: "failed", reason: "hq_unreachable" });
    assert.deepEqual(asked, [REPORT]); assert.deepEqual(logged, [["[pilot-health] not sent", "hq_unreachable"]]);
  } finally { for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]; Object.assign(process.env, saved); }

  // Once an hour, on the address of the route that exists.
  const crons = (JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] }).crons.filter(cron => cron.path.includes("pilot-health"));
  assert.deepEqual(crons.map(cron => cron.path), ["/api/pilot-health/send"]);
  assert.match(crons[0].schedule, /^([0-5]?\d) \* \* \* \*$/);
  assert.ok(existsSync("app/api/pilot-health/send/route.ts"));
  for (const path of ["app/api/internal/hq-pilots/report/route.ts", "app/api/internal/hq-worker/pilots/route.ts", "app/api/pilot-health/send/route.ts"])
    assert.ok((JSON.parse(readFileSync("lib/living-map/atlas-routes.json", "utf8")) as string[]).includes(path), path);
});

test("on the merchant app only the timer's address is open, and HQ's addresses do not exist", async () => {
  const saved = { ...process.env };
  for (const name of ["THREADFLO_HOSTED_HQ", "THREADFLO_HQ_DATABASE_URL", "THREADFLO_ENGINEERING_ORIGIN"]) delete process.env[name];
  try {
    const { middleware } = await import("../middleware"), { NextRequest } = await import("next/server"), report = await import("../app/api/internal/hq-pilots/report/route");
    const through = async (path: string, method = "GET") => {
      const response = await middleware(new NextRequest("https://app.example.test" + path, { method, headers: { host: "app.example.test" } }));
      return response.headers.get("x-middleware-next") === "1" ? "through" : response.status;
    };
    // The route itself then asks for the timer's secret.
    assert.equal(await through("/api/pilot-health/send"), "through");
    for (const path of ["/api/pilot-health/send/x", "/api/pilot-health", "/api/pilot-health/sendx", "/api/pilot-health/other"]) assert.equal(await through(path), 401, path);
    assert.equal(await through("/api/internal/hq-pilots/report", "POST"), 401);
    assert.equal(await through("/api/internal/hq-worker/pilots"), 401);
    // Even past the sign-in, the app has no HQ in it: the report address is not found, whatever key is sent.
    const answer = await report.POST(new NextRequest("https://app.example.test/api/internal/hq-pilots/report", { method: "POST", headers: { host: "app.example.test", authorization: "Bearer " + KEY }, body: JSON.stringify({ action: "shops" }) }));
    assert.equal(answer.status, 404); assert.deepEqual(await answer.json(), { error: "not_found" });
  } finally { for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]; Object.assign(process.env, saved); }
});

test("on HQ the app's address is open for POST only on HQ's own host, and fails closed", async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { THREADFLO_HOSTED_HQ: "1", VERCEL_ENV: "preview", SATVASEEKR_APP_ENV: "staging", THREADFLO_HQ_SUPABASE_REF: "abcdefghijklmnopqrst", NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon", THREADFLO_ENGINEERING_ORIGIN: "https://hq.example.test" });
  try {
    const { middleware } = await import("../middleware"), { NextRequest } = await import("next/server"), report = await import("../app/api/internal/hq-pilots/report/route");
    const call = (path: string, method: string, host = "hq.example.test") => middleware(new NextRequest("https://hq.example.test" + path, { method, headers: { host } }));
    const path = "/api/internal/hq-pilots/report", passed = (response: Response) => response.headers.get("x-middleware-next") === "1";
    assert.ok(passed(await call(path, "POST")));
    for (const method of ["GET", "PUT", "PATCH", "DELETE"]) assert.equal((await call(path, method)).status, 404, method);
    assert.equal((await call(path + "/x", "POST")).status, 404);
    assert.equal((await call(path, "POST", "elsewhere.example.test")).status, 404);
    // The founders' own address is not open to a caller with no sign-in, and HQ has no timer address.
    assert.ok(!passed(await call("/api/internal/hq-worker/pilots", "GET")));
    assert.ok(!passed(await call("/api/internal/hq-worker/pilots", "POST")));
    assert.ok(!passed(await call("/api/pilot-health/send", "GET")));
    // The route: another host is not found, and with no database set it is unavailable, not open.
    const post = (host: string) => report.POST(new NextRequest("https://hq.example.test" + path, { method: "POST", headers: { host, authorization: "Bearer " + KEY }, body: JSON.stringify({ action: "shops" }) }));
    assert.equal((await post("elsewhere.example.test")).status, 404);
    delete process.env.THREADFLO_HQ_DATABASE_URL;
    const closed = await post("hq.example.test");
    assert.equal(closed.status, 503); assert.ok(!JSON.stringify(await closed.json()).includes("shops"));
  } finally { for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name]; Object.assign(process.env, saved); }
});
