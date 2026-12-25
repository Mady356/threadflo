import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import type { Ask } from "../lib/living-map/hq-research";
import { askQuestion, drawLimit, followUp, forgetQuestionsStored, questionsView, setQuestion, type MapItem } from "../lib/living-map/hq-research-questions";

const code = (name: string) => ({ code: name });

test("Research questions: ask, reason further, decide, on real Postgres as HQ's own login", async t => {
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
  const mady = { id: randomUUID(), label: "mady" }, advik = { id: randomUUID(), label: "advik" };
  const items: MapItem[] = [{ id: "module:purchase", name: "Purchase", part: "App", purpose: "Buy stock." }, { id: "integration:tally", name: "Tally", part: "Integrations", purpose: "Send entries to Tally." }];
  const seen: { system: string; data: any }[] = [];
  const model = (answer: unknown): Ask => async (system, data) => { seen.push({ system, data }); return answer; };

  await admin.query("DROP TABLE IF EXISTS threadflo_hq.research_questions"); forgetQuestionsStored();
  assert.deepEqual(await questionsView(app, true), { state: "unstored", model: true, questions: [] });
  await assert.rejects(askQuestion(app, mady, { question: "Anything?" }, model({}), items), code("questions_unstored"));
  assert.equal((await questionsView(null, false)).state, "unavailable");
  await sql("014_research.sql"); await sql("021_research_questions.sql"); await sql("021_research_questions.sql"); forgetQuestionsStored();
  for (const role of ["anon", "authenticated", "service_role"]) assert.equal((await admin.query("SELECT has_table_privilege($1, 'threadflo_hq.research_questions', 'select') AS may", [role])).rows[0].may, false);
  await admin.query("DELETE FROM threadflo_hq.research_limits");

  // ---------------------------------------------------------------- Ask
  const words = "What happens if a return has no invoice?";
  const { question: first } = await askQuestion(app, mady, { question: "  " + words + " " }, model({ title: "Returns without the invoice", answer: "It touches Purchase and Tally.",
    parts: [{ id: "module:purchase", why: "The return starts from the invoice.", risk: false }, { id: "module:nowhere", why: "invented" }],
    breaks: [{ id: "module:purchase", breaks: "No bill to reduce. Write to someone@example.test", fix: "Credit the supplier." }] }), items);
  assert.deepEqual([first.question, first.title, first.status, first.author, first.version, first.summary], [words, "Returns without the invoice", "exploring", "mady", 1, "It touches Purchase and Tally."]);
  assert.deepEqual(first.parts, [{ id: "module:purchase", why: "The return starts from the invoice.", risk: true }]);
  // An address a model wrote never reaches the page.
  assert.deepEqual(first.breaks, [{ id: "module:purchase", breaks: "No bill to reduce. Write to [email address]", fix: "Credit the supplier." }]);
  // The model got the question and the map as data, and nothing else.
  assert.deepEqual([Object.keys(seen[0].data), seen[0].data.question, seen[0].data.items.length], [["question", "items"], words, 2]);
  // Refused before the model is asked: nothing typed, too long, something like a key, no model.
  const calls = seen.length;
  await assert.rejects(askQuestion(app, mady, { question: "   " }, model({}), items), code("invalid_question"));
  await assert.rejects(askQuestion(app, mady, { question: "x".repeat(401) }, model({}), items), code("invalid_question"));
  await assert.rejects(askQuestion(app, mady, { question: "Is sk-ant-" + "a".repeat(40) + " safe?" }, model({}), items), code("private_text"));
  await assert.rejects(askQuestion(app, mady, { question: words }, null, items), code("model_unavailable"));
  assert.equal(seen.length, calls);
  // A model that answers nothing saves nothing. One that names no part still saves the question, under "Not sorted yet".
  await assert.rejects(askQuestion(app, mady, { question: words }, model(null), items), code("model_refused"));
  const { question: loose } = await askQuestion(app, advik, { question: "Notes from a call" }, model({}), items);
  assert.deepEqual([loose.title, loose.parts, loose.author], ["Notes from a call", [], "advik"]);
  // Both founders see every question, newest first.
  assert.deepEqual((await questionsView(app, false)).questions.map(item => item.title), ["Notes from a call", "Returns without the invoice"]);

  // ---------------------------------------------------------------- Reason further
  const { question: second } = await followUp(app, advik, { id: first.id, asks: "What if the supplier has closed down?" }, model({ answer: "Then it is a stock write-off.",
    parts: [{ id: "module:purchase", why: "again" }, { id: "integration:tally", why: "The ledger entry changes.", risk: false }], breaks: [{ id: "integration:tally", breaks: "Tally expects a bill.", fix: "Post a journal entry." }] }), items, new Date("2026-12-25T10:00:00Z"));
  assert.deepEqual(second.parts.map(part => [part.id, part.risk]), [["module:purchase", true], ["integration:tally", true]]);
  assert.deepEqual([second.breaks.length, second.version, second.turns], [2, 2, [{ asked: "What if the supplier has closed down?", answer: "Then it is a stock write-off.", by: "advik", at: "2026-12-25T10:00:00.000Z" }]]);
  const sent = seen.at(-1)!.data;
  assert.deepEqual([sent.question, sent.asks, sent.parts[0].name, sent.earlier], [words, "What if the supplier has closed down?", "Purchase", []]);
  await assert.rejects(followUp(app, advik, { id: first.id, asks: "And then?" }, model({ parts: [] }), items), code("model_refused"));
  await assert.rejects(followUp(app, advik, { id: randomUUID(), asks: "And then?" }, model({ answer: "x" }), items), code("unknown_question"));
  await assert.rejects(followUp(app, advik, { id: "nope", asks: "And then?" }, model({ answer: "x" }), items), code("invalid_command"));

  // ---------------------------------------------------------------- Status and the decision
  await assert.rejects(setQuestion(app, mady, { id: first.id, version: 1, status: "ready" }), code("stale"));
  const { question: ready } = await setQuestion(app, mady, { id: first.id, version: 2, status: "ready" });
  assert.deepEqual([ready!.status, ready!.version, ready!.decision], ["ready", 3, null]);
  await assert.rejects(setQuestion(app, mady, { id: first.id, version: 3, status: "decided", decision: "  " }), code("invalid_decision"));
  await assert.rejects(setQuestion(app, mady, { id: first.id, version: 3, status: "shipped" }), code("invalid_command"));
  const decision = await setQuestion(app, mady, { id: first.id, version: 3, status: "decided", decision: " Allow it, as a credit against the supplier. " }), decided = decision.question;
  assert.deepEqual([decided!.status, decided!.decision], ["decided", "Allow it, as a credit against the supplier."]);
  assert.equal((await admin.query("SELECT decided_by FROM threadflo_hq.research_questions WHERE id=$1", [first.id])).rows[0].decided_by, mady.id);
  // The decision is also a decision note on each item the question touches, where an item's page and its jobs read notes.
  const chats = (await admin.query("SELECT to_regclass('threadflo_hq.chat_notes') IS NOT NULL AND to_regclass('threadflo_hq.chat_actions') IS NOT NULL AS found")).rows[0].found;
  const notes = async () => (await admin.query("SELECT component, kind, summary, detail, author, connection, deleted_at IS NULL AS live FROM threadflo_hq.chat_notes WHERE key LIKE $1 ORDER BY key", ["rq\\_" + first.id + "%"])).rows;
  if (chats) {
    assert.equal(decision.saved, 2);
    assert.deepEqual(await notes(), ["module:purchase", "integration:tally"].map(component => ({ component, kind: "decision", summary: "Allow it, as a credit against the supplier.",
      detail: "Decided in Research, on the question “Returns without the invoice”.", author: mady.id, connection: null, live: true })));
  } else assert.equal(decision.saved, 0);
  // Opening it again clears the decision and takes the notes back; the database holds status and decision together.
  assert.equal((await setQuestion(app, advik, { id: first.id, version: 4, status: "exploring" })).question!.decision, null);
  if (chats) assert.deepEqual((await notes()).map(note => note.live), [false, false]);
  // Deciding again, with a long decision: the note's line is cut, and the whole decision is in its detail.
  const long = "Allow it. " + "The return is recorded as a credit against the supplier and never against a bill. ".repeat(4).trim();
  const again = await setQuestion(app, advik, { id: first.id, version: 5, status: "decided", decision: long });
  if (chats) {
    const live = (await notes()).filter(note => note.live);
    assert.deepEqual([again.saved, live.length, live[0].summary.length <= 200, live[0].summary.endsWith("…"), live[0].detail.endsWith(long), live[0].author], [2, 2, true, true, true, advik.id]);
  }
  await setQuestion(app, advik, { id: first.id, version: 6, status: "exploring" });
  await assert.rejects(app.query("UPDATE threadflo_hq.research_questions SET status='decided' WHERE id=$1", [first.id]), code("23514"));
  // The app's login can never change what was asked, nor delete a question: removing hides it.
  await assert.rejects(app.query("UPDATE threadflo_hq.research_questions SET question='x'"), code("42501"));
  await assert.rejects(app.query("DELETE FROM threadflo_hq.research_questions"), code("42501"));
  assert.deepEqual(await setQuestion(app, advik, { id: loose.id, version: 1, remove: true }), { question: null });
  assert.deepEqual((await questionsView(app, false)).questions.map(item => item.id), [first.id]);
  assert.equal((await admin.query("SELECT count(*)::int AS n FROM threadflo_hq.research_questions")).rows[0].n, 2);

  // ---------------------------------------------------------------- The hourly limit, each founder's own
  await admin.query("UPDATE threadflo_hq.research_limits SET used=$1 WHERE founder=$2 AND action='draw'", [drawLimit, mady.id]);
  await assert.rejects(askQuestion(app, mady, { question: words }, model({}), items), code("too_many"));
  await askQuestion(app, advik, { question: words }, model({ title: "Again" }), items);
});
