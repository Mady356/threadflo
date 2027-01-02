// Tests of HQ Problems storage (supabase/hq/026_problems.sql, docs/architecture/hq-problems.md) on real Postgres, as HQ's
// own login. The tree and the typing checks are tested in hq-problems-tests.ts. Needs the throwaway database of npm run test:hq-worker.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { sampleId, sampleProblems } from "../lib/hq-problems/sample";
import { problemsPage } from "../lib/hq-problems/service";
import { agreeProblems, forgetProblemsStored, moveProblem, problemRows, removeProblem, restoreProblem, saveProblem } from "../lib/hq-problems/store";
import { below, detailOf, grow, MOST_LEVELS, MOST_PROBLEMS, type Problem } from "../lib/hq-problems/view";

const code = (name: string) => ({ code: name });
const known = (id: string) => id === "module:purchase" || id === "module:sales";

test("Problems: the tree the founders change, on real Postgres as HQ's own login", async t => {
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
  const tree = async () => grow(await problemRows(app));
  /** What the page shows, in order: "1.1 Bills are retyped". */
  const lines = async () => below((await tree()).statement!).map(branch => branch.number + " " + branch.name);
  const shown = async (id: string) => { const found = (await tree()).find.get(id); assert.ok(found, id); return found; };
  const save = async (founder: string, input: Record<string, unknown>) => (await saveProblem(app, founder, input, known)).id;
  /** A change made from what the page shows now, sent whole, the way the page sends it. */
  const change = async (founder: string, id: string, changed: Record<string, unknown>) => { const now = await shown(id); return save(founder, { id, version: now.version, name: now.name, ...detailOf(now), ...changed }); };

  // ---------------------------------------------------------------- Before the migration
  await admin.query("DROP TABLE IF EXISTS threadflo_hq.problems"); forgetProblemsStored();
  assert.deepEqual(await problemsPage(app), { state: "unstored", sample: false, problems: [] });
  assert.equal((await problemsPage(null)).state, "unavailable");
  await assert.rejects(save(mady, { name: "Running a shop is hard work." }), code("problems_unstored"));
  await assert.rejects(moveProblem(app, { id: randomUUID(), to: "up" }), code("problems_unstored"));
  // Safe to run again, and closed to every login but HQ's own.
  await sql("026_problems.sql"); await sql("026_problems.sql"); forgetProblemsStored();
  for (const role of ["anon", "authenticated", "service_role"]) assert.equal((await one("SELECT has_table_privilege($1, 'threadflo_hq.problems', 'select') AS may", [role])).may, false);
  assert.equal((await one("SELECT relrowsecurity FROM pg_class WHERE oid = 'threadflo_hq.problems'::regclass")).relrowsecurity, true);
  assert.deepEqual(await problemsPage(app), { state: "ready", sample: false, problems: [] });

  // ---------------------------------------------------------------- The statement, and problems under problems
  await assert.rejects(save(mady, { name: "Stock hides", parent: randomUUID() }), code("no_parent"));
  const top = await save(mady, { name: "Running a shop takes more hours than selling does." });
  await assert.rejects(save(advik, { name: "Another statement." }), code("statement_there"));
  await assert.rejects(app.query("INSERT INTO threadflo_hq.problems (id, position, name, created_by, updated_by) VALUES ($1, 1, 'Another', $2, $2)", [randomUUID(), advik]), code("23505"));
  const stock = await save(mady, { name: "Stock hides", parent: top, happens: "Nobody knows where a piece is." });
  const money = await save(advik, { name: "Money is late", parent: top });
  const counts = await save(mady, { name: "Counts are wrong", parent: stock });
  const bills = await save(mady, { name: "Bills are retyped", parent: stock });
  const typing = await save(advik, { name: "Codes change", parent: bills });
  assert.deepEqual(await lines(), ["1 Stock hides", "1.1 Counts are wrong", "1.2 Bills are retyped", "1.2.1 Codes change", "2 Money is late"]);
  // What a founder adds is theirs, not a suggestion.
  assert.deepEqual((await problemRows(app)).map(row => row.suggested), [false, false, false, false, false, false]);
  const view = await problemsPage(app, founder => founder === advik ? "advik" : null);
  assert.deepEqual([view.problems.find(row => row.id === money)!.updatedBy, view.problems.find(row => row.id === stock)!.updatedBy], ["advik", null]);
  assert.match(view.problems[0].updatedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

  // ---------------------------------------------------------------- Changing one
  const proof = { id: "p1", kind: "told", who: "Owner of an invented shop", words: "I look for it all morning.", link: null };
  await change(advik, stock, { proof: [proof], costs: { text: "An hour a day", link: "https://example.com/hour" }, measure: "Hours a day", paid: { kind: "person", what: "A storeman", price: "₹9,000 a month", link: null }, parts: ["module:purchase"], why: ["No list"] });
  const full = await shown(stock);
  assert.deepEqual(detailOf(full), { happens: "Nobody knows where a piece is.", why: ["No list"], proof: [proof], costs: { text: "An hour a day", link: "https://example.com/hour" }, measure: "Hours a day", paid: { kind: "person", what: "A storeman", price: "₹9,000 a month", link: null }, parts: ["module:purchase"], note: null, proposed: null });
  assert.equal(full.version, 2);
  // The second founder's stale edit is refused, not written over the first.
  await assert.rejects(save(mady, { id: stock, version: 1, name: "Stock is lost" }), code("stale"));
  await assert.rejects(save(mady, { id: stock, name: "Stock is lost" }), code("invalid_command"));
  await assert.rejects(save(mady, { id: randomUUID(), version: 1, name: "Stock is lost" }), code("not_found"));
  await assert.rejects(save(mady, { id: "1.1", version: 1, name: "Stock is lost" }), code("invalid_command"));
  await assert.rejects(change(mady, stock, { parts: ["module:bakery"] }), code("invalid_part"));
  // A part that has left the Map since stays where it is, and does not block another change.
  await saveProblem(app, mady, { id: stock, version: 2, name: "Stock hides", ...detailOf(full), note: "Ask in Surat." }, () => false);
  assert.deepEqual([(await shown(stock)).parts, (await shown(stock)).note], [["module:purchase"], "Ask in Surat."]);
  // HQ's own login can hide a problem and can never delete one, or change who added it.
  await assert.rejects(app.query("DELETE FROM threadflo_hq.problems"), code("42501"));
  await assert.rejects(app.query("UPDATE threadflo_hq.problems SET created_by = $1", [advik]), code("42501"));

  // ---------------------------------------------------------------- Order, and moving to another place
  await moveProblem(app, { id: money, to: "up" });
  assert.deepEqual(await lines(), ["1 Money is late", "2 Stock hides", "2.1 Counts are wrong", "2.2 Bills are retyped", "2.2.1 Codes change"]);
  // A place is not a change to the words, so a form that is open on it can still be saved.
  assert.equal((await shown(money)).version, 1);
  await moveProblem(app, { id: money, to: "up" });
  await moveProblem(app, { id: money, to: "down" }); await moveProblem(app, { id: money, to: "down" });
  assert.deepEqual((await lines())[0], "1 Stock hides");
  await assert.rejects(moveProblem(app, { id: money, to: "left" }), code("invalid_command"));
  await assert.rejects(moveProblem(app, { id: top, to: "down" }), code("statement_stays"));
  await assert.rejects(moveProblem(app, { id: randomUUID(), to: "down" }), code("not_found"));
  // It takes everything under it along. It cannot go under itself, or under one of its own.
  await change(mady, bills, { parent: money });
  assert.deepEqual(await lines(), ["1 Stock hides", "1.1 Counts are wrong", "2 Money is late", "2.1 Bills are retyped", "2.1.1 Codes change"]);
  await assert.rejects(change(mady, bills, { parent: bills }), code("under_itself"));
  await assert.rejects(change(mady, money, { parent: typing }), code("under_itself"));
  await assert.rejects(change(mady, money, { parent: randomUUID() }), code("no_parent"));
  // The statement stays on top whatever it is sent, and its words can change.
  await save(advik, { id: top, version: 1, name: "Running a shop takes every hour there is.", parent: money });
  assert.equal((await tree()).statement!.name, "Running a shop takes every hour there is.");
  // As deep as the page can show, and no deeper: neither by adding nor by moving.
  let deep = typing;
  for (let level = 4; level <= MOST_LEVELS; level++) deep = await save(mady, { name: "Level " + level, parent: deep });
  assert.equal((await shown(deep)).level, MOST_LEVELS);
  await assert.rejects(save(mady, { name: "Too far", parent: deep }), code("too_deep"));
  await assert.rejects(change(mady, money, { parent: stock }), code("too_deep"));

  // ---------------------------------------------------------------- Taking one off, and putting it back
  const gone = await shown(money), under = below(gone).length;
  await assert.rejects(removeProblem(app, advik, { id: money, version: gone.version, below: under - 1 }), code("stale"));
  await assert.rejects(removeProblem(app, advik, { id: money, version: gone.version - 1, below: under }), code("stale"));
  await assert.rejects(removeProblem(app, advik, { id: top, version: 2, below: 99 }), code("statement_stays"));
  // One under it goes first, on its own. Then the rest, in one step.
  const last = await shown(deep);
  await removeProblem(app, mady, { id: deep, version: last.version, below: 0 });
  assert.deepEqual(await removeProblem(app, advik, { id: money, version: gone.version, below: under - 1 }), { ok: true, id: money, removed: under });
  assert.deepEqual(await lines(), ["1 Stock hides", "1.1 Counts are wrong"]);
  await assert.rejects(change(mady, stock, { parent: money }), code("no_parent"));
  await assert.rejects(restoreProblem(app, mady, { id: deep }), code("no_parent"));
  const people = await save(mady, { name: "Staff leave", parent: top });
  // Back where it was, with what went in the same step. What was taken off before stays off.
  assert.deepEqual(await restoreProblem(app, mady, { id: money }), { ok: true, id: money, restored: under });
  assert.deepEqual((await lines()).filter(line => !/Level/.test(line)), ["1 Stock hides", "1.1 Counts are wrong", "2 Money is late", "2.1 Bills are retyped", "2.1.1 Codes change", "3 Staff leave"]);
  assert.equal((await tree()).find.has(deep), false);
  assert.deepEqual(await restoreProblem(app, mady, { id: money }), { ok: true, id: money, restored: 0 });
  await assert.rejects(restoreProblem(app, mady, { id: randomUUID() }), code("not_found"));
  assert.equal((await one("SELECT count(*)::int AS n FROM threadflo_hq.problems WHERE deleted_at IS NOT NULL")).n, 1);

  // ---------------------------------------------------------------- Two founders at once
  const before = await shown(people);
  const both = await Promise.allSettled([mady, advik].map(founder => save(founder, { id: people, version: before.version, name: "Staff leave " + founder.slice(0, 4) })));
  assert.deepEqual(both.map(result => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal((both.find(result => result.status === "rejected") as PromiseRejectedResult).reason.code, "stale");
  await Promise.all([moveProblem(app, { id: people, to: "up" }), moveProblem(app, { id: stock, to: "down" }), save(mady, { name: "Late suppliers", parent: top }), save(advik, { name: "Lost parcels", parent: top })]);
  assert.deepEqual((await admin.query("SELECT position FROM threadflo_hq.problems WHERE parent = $1 AND deleted_at IS NULL ORDER BY position", [top])).rows.map(row => row.position), [1, 2, 3, 4, 5]);

  // ---------------------------------------------------------------- Suggestions
  // The tree Claude wrote goes in by hand as one list, each problem marked as a suggestion.
  await admin.query("TRUNCATE threadflo_hq.problems");
  const load = async (problems: Problem[]) => admin.query(`INSERT INTO threadflo_hq.problems (id, parent, position, name, detail, suggested, created_by, updated_by)
    SELECT id, parent, position, name, detail, suggested, $2, $2 FROM jsonb_to_recordset($1::jsonb) AS t(id uuid, parent uuid, position integer, name text, detail jsonb, suggested boolean)`,
    [JSON.stringify(problems.map(problem => ({ ...problem, detail: detailOf(problem) }))), mady]);
  await load(sampleProblems().map(problem => ({ ...problem, suggested: problem.parent !== null })));
  const at = (number: string) => shown(sampleId(number));
  assert.deepEqual([(await at("1.1.1")).number, (await at("1.1.1")).suggested, (await tree()).statement!.suggested], ["1.1.1", true, false]);
  assert.deepEqual(detailOf(await at("1.1.1")), detailOf(sampleProblems().find(problem => problem.id === sampleId("1.1.1"))));
  // Words Claude proposes for the agreed statement sit beside the founder's own until a founder takes them.
  const agreed = (await tree()).statement!;
  assert.deepEqual([agreed.name, Boolean(agreed.proposed)], [sampleProblems()[0].name, true]);
  await change(mady, agreed.id, { name: agreed.proposed, proposed: null });
  const taken = (await tree()).statement!;
  assert.deepEqual([taken.name, taken.proposed, taken.suggested, taken.version], [agreed.proposed, null, false, 2]);
  // Adding what a shop said, or saving it as it was, is not agreeing to it. Changing the words or its place makes it the founder's own.
  await change(mady, sampleId("1.1.1"), { proof: [proof] });
  await change(mady, sampleId("1.1.1"), {});
  assert.deepEqual([(await at("1.1.1")).suggested, (await at("1.1.1")).version], [true, 3]);
  await change(mady, sampleId("1.1.1"), { name: "Nobody writes down what sells out" });
  await change(mady, sampleId("1.1.2"), { costs: { text: "A tray a day", link: null } });
  await change(mady, sampleId("1.2.1"), { parent: sampleId("2") });
  assert.deepEqual(await Promise.all(["1.1.1", "1.1.2", "1.2.1", "1.2"].map(async number => (await at(number)).suggested)), [false, false, false, true]);
  // A founder agrees to the words on screen. If one of them has changed since, nothing is agreed to.
  const two = await at("2"), all = [two, ...below(two)].map(({ id, version }) => ({ id, version }));
  await change(advik, sampleId("2.1"), { proof: [proof] });
  await assert.rejects(agreeProblems(app, mady, { items: all }), code("stale"));
  assert.equal((await at("2")).suggested, true);
  const fresh = [await at("2"), ...below(await at("2"))], open = fresh.filter(branch => branch.suggested).length;
  assert.deepEqual(await agreeProblems(app, mady, { items: fresh.map(({ id, version }) => ({ id, version })) }), { ok: true, agreed: open });
  assert.ok([await at("2"), ...below(await at("2"))].every(branch => !branch.suggested));
  for (const items of [undefined, [], "all", [null], [{ id: sampleId("1") }], [{ version: 1 }]]) await assert.rejects(agreeProblems(app, mady, { items }), code("invalid_command"));

  // ---------------------------------------------------------------- How many fit
  await admin.query("TRUNCATE threadflo_hq.problems");
  const full_top = await save(mady, { name: "A full page." });
  await admin.query("INSERT INTO threadflo_hq.problems (id, parent, position, name, created_by, updated_by) SELECT gen_random_uuid(), $1, n, 'Problem ' || n, $2, $2 FROM generate_series(1, $3::int) AS n", [full_top, mady, MOST_PROBLEMS - 1]);
  const final = await save(mady, { name: "The last one", parent: full_top });
  assert.equal((await shown(final)).number, String(MOST_PROBLEMS));
  await assert.rejects(save(mady, { name: "One too many", parent: full_top }), code("too_many"));
  await removeProblem(app, mady, { id: final, version: 1, below: 0 });
  await save(mady, { name: "In its place", parent: full_top });
  await assert.rejects(restoreProblem(app, mady, { id: final }), code("too_many"));
  await admin.query("TRUNCATE threadflo_hq.problems");
});
