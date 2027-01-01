// Finishing a to-do on Today, on a real Postgres with every HQ migration (supabase/hq/024_todo_steps.sql).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { Pool } from "pg";
import { claimSteps, describeTodo, workTodo, writeSteps } from "../lib/living-map/hq-todo-how";
import { howText } from "../lib/living-map/hq-todo-how-view";
import { addTodo, editTodo, forgetTodosStored, insertChatTodo, openTodos, todosView } from "../lib/living-map/hq-todos";

test("steps, answers, files, a yes, a question when stuck, and HQ's suggestions", async t => {
  const host = process.env.THREADFLO_HQ_TEST_SOCKET; assert.match(host ?? "", /^\/(?:private\/)?tmp\/threadflo-hq-pg\.[a-zA-Z0-9]+$/);
  const options = { host, database: "postgres", port: 56771 }, admin = new Pool(options), app = new Pool({ ...options, user: "threadflo_hq_runtime", max: 6 }); t.after(async () => { await app.end(); await admin.end(); });
  const sql = async (name: string) => admin.query(await readFile(new URL("../supabase/hq/" + name, import.meta.url), "utf8"));
  await admin.query("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE threadflo_hq_runtime LOGIN");
  for (const name of (await readdir(new URL("../supabase/hq/", import.meta.url))).filter(file => /^\d{3}_.*\.sql$/.test(file) && file < "024").sort()) { await sql(name); if (name.startsWith("001")) await admin.query("GRANT threadflo_hq_writer TO threadflo_hq_runtime"); }
  forgetTodosStored();
  const people = ["mady", "advik"], mady = { id: randomUUID(), label: "mady" }, advik = { id: randomUUID(), label: "advik" };
  const view = async (who = mady) => todosView(app, { people, viewer: who, today: "2026-12-27", jobTitle: () => null, suggests: true }), get = async (id: string) => (await view()).todos.find(todo => todo.id === id)!;
  const work = async (id: string, input: Record<string, unknown>, who = mady, ask: Parameters<typeof workTodo>[4] = null) => workTodo(app, who, { id, since: (await get(id)).updatedAt, ...input }, people, ask), add = async (text: string, owner = "mady", who = mady) => (await addTodo(app, who, { text, owner }, people)).id;
  const code = (expected: string) => ({ code: expected }), says = async (id: string) => { const { todos } = await view(); return howText(todos.find(todo => todo.id === id)!, todos); };

  // Before the file is run: to-dos work as before, and anything new says what is missing.
  const top = await add("Top up OpenAI and set a spending limit"); let shown = await view(); assert.deepEqual([shown.state, shown.steps, shown.suggests, shown.todos[0].how], ["ready", false, false, null]); await assert.rejects(work(top, { do: "steps", steps: [{ text: "x" }] }), code("how_unstored")); assert.deepEqual(await claimSteps(app), []);
  await sql("024_todo_steps.sql"); await sql("024_todo_steps.sql"); assert.deepEqual([(await view()).steps, (await view()).suggests], [true, true]);
  for (const role of ["anon", "authenticated", "service_role"]) { const client = await admin.connect(); try { await client.query("SET ROLE " + role); await assert.rejects(client.query("SELECT 1 FROM threadflo_hq.todo_how"), code("42501")); } finally { await client.query("RESET ROLE"); client.release(); } }
  await assert.rejects(app.query("DELETE FROM threadflo_hq.todo_how"), code("42501"));

  // Steps: ticked one by one, the last one finishes it, and an older copy never wins.
  await work(top, { do: "steps", steps: [{ text: "Add credit", link: "https://platform.openai.com/settings", button: "Open billing" }, { text: "Set a limit" }] }); let { how, updatedAt, lastChange } = await get(top); assert.equal(await says(top), "2 steps"); assert.equal(lastChange, "steps");
  await work(top, { do: "tick", step: how!.steps[0].id, done: true }); assert.equal(await says(top), "Step 2 of 2"); await assert.rejects(workTodo(app, advik, { id: top, since: updatedAt, do: "tick", step: how!.steps[1].id, done: true }, people), code("entry_changed"));
  await assert.rejects(work(top, { do: "tick", step: "nothere1", done: true }), code("invalid_command")); await assert.rejects(work(top, { do: "steps", steps: [{ text: "x", link: "javascript:alert(1)" }] }), code("bad_link")); await assert.rejects(work(top, { do: "steps", steps: [{ text: "the login is Hunter2024!" }] }), code("private_text")); await assert.rejects(work(top, { do: "release" }), code("invalid_command"));
  await work(top, { do: "tick", step: how!.steps[1].id, done: true }); assert.deepEqual([(await get(top)).status, Boolean((await get(top)).doneAt)], ["done", true]);

  // A question from the other founder: the answer finishes it, comes back to the one who asked, and may be kept.
  const prefix = await add("What does each Palki prefix mean?", "advik"); assert.equal(await says(prefix), "Question from Mady"); await work(prefix, { do: "answer", answer: "LH is lehenga.\nSR is saree.", decision: true }, advik);
  let answered = await get(prefix); assert.deepEqual([answered.status, answered.how!.answer, answered.how!.answeredLabel, answered.how!.seen, answered.lastChange], ["done", "LH is lehenga.\nSR is saree.", "advik", false, "answered"]);
  assert.deepEqual((await admin.query("SELECT kind, summary, author_label, connection FROM threadflo_hq.chat_notes")).rows, [{ kind: "decision", summary: "What does each Palki prefix mean? LH is lehenga. SR is saree.", author_label: "advik", connection: null }]);
  await work(prefix, { do: "seen" }); answered = await get(prefix); assert.deepEqual([answered.how!.seen, answered.updatedLabel], [true, "advik"]); await work(prefix, { do: "again" }); assert.deepEqual([(await get(prefix)).status, (await get(prefix)).how!.answer], ["open", null]);
  // An unread answer stays for the one who asked, longer than a done to-do does.
  await work(prefix, { do: "answer", answer: "Same as before" }, advik); await admin.query("UPDATE threadflo_hq.todos SET done_at=clock_timestamp() - interval '20 days' WHERE id=$1", [prefix]); assert.ok(await get(prefix)); await work(prefix, { do: "seen" }); assert.equal(await get(prefix), undefined);

  // Yes is kept as a decision and finishes it. Not yet keeps it on the list with the reason.
  const release = await add("Approve releasing the new screens"); await work(release, { do: "ask", ask: "choice" }); assert.equal(await says(release), "Yes or no"); await work(release, { do: "answer", yes: false, why: "after the pilot" }); assert.deepEqual([(await get(release)).status, await says(release)], ["open", "Not yet: after the pilot"]);
  await work(release, { do: "answer", yes: true }); assert.equal((await get(release)).status, "done"); assert.equal((await admin.query("SELECT summary FROM threadflo_hq.chat_notes ORDER BY created_at DESC LIMIT 1")).rows[0].summary, "Yes: Approve releasing the new screens");

  // Files: only ones HQ really stored, two uploads never undo each other, and enough of them ticks the step.
  const bills = await add("Upload 3 bills", "advik"); await work(bills, { do: "steps", steps: [{ text: "Add them here", files: { category: "supplier-bills", count: 3 } }, { text: "Say it is done" }] }); const [step] = (await get(bills)).how!.steps;
  const file = async (state = "stored") => { const id = randomUUID(); await admin.query("INSERT INTO threadflo_hq.files(id, category, title, name, mime, bytes, path, source, state, created_by, updated_by) VALUES ($1,'supplier-bills','Bill','a.pdf','application/pdf',5,$2,'hq',$3,$4,$4)", [id, `supplier-bills/2026/${id}-a.pdf`, state, advik.id]); return id; };
  await assert.rejects(work(bills, { do: "files", step: step.id, files: [randomUUID()] }), code("invalid_command")); await assert.rejects(work(bills, { do: "files", step: step.id, files: [await file("pending")] }), code("invalid_command"));
  const [a, b, c] = [await file(), await file(), await file()]; await Promise.all([workTodo(app, mady, { id: bills, do: "files", step: step.id, files: [a] }, people), workTodo(app, advik, { id: bills, do: "files", step: step.id, files: [b] }, people)]); assert.equal(await says(bills), "2 of 3 added");
  await work(bills, { do: "files", step: step.id, files: [b, c] }); assert.deepEqual([(await get(bills)).how!.steps[0].stored.length, (await get(bills)).how!.steps[0].done, await says(bills)], [3, true, "Step 2 of 2"]);

  // Stuck: a question on the other list, one at a time. The answer shows on the to-do that waited, for as long as it is open.
  const form = await add("Fill in Shiprocket's partner form"); await work(form, { do: "stuck", owner: "advik", question: "Which GST number before we are registered" }); assert.equal(await says(form), "Waiting on Advik"); await assert.rejects(work(form, { do: "stuck", owner: "advik", question: "Another" }), code("entry_changed")); await assert.rejects(work(form, { do: "stuck", owner: "stranger", question: "x" }), code("invalid_command"));
  const asked = (await view()).todos.find(todo => todo.how?.parent === form)!; assert.deepEqual([asked.owner, asked.how!.ask, await says(asked.id)], ["advik", "answer", "Question from Mady"]); await work(asked.id, { do: "answer", answer: "None. Say it is pending." }, advik); await work(asked.id, { do: "seen" }); assert.equal(await says(form), null);
  await admin.query("UPDATE threadflo_hq.todos SET done_at=clock_timestamp() - interval '20 days' WHERE id=$1", [asked.id]); assert.equal((await get(asked.id)).how!.answer, "None. Say it is pending."); await editTodo(app, mady, { id: form, since: (await get(form)).updatedAt, fields: { status: "done" } }, people); assert.equal(await get(asked.id), undefined);

  // By itself: each new to-do once, whoever added it. Not a question, not a finished job's, not an old one, not one with steps.
  await admin.query("UPDATE threadflo_hq.todos SET created_at=clock_timestamp() - interval '2 days'"); assert.deepEqual(await claimSteps(app), []);
  const order = await add("Order tags for the pilot"), note = randomUUID(), told: { todo: string }[] = []; await add("Which printer?"); await admin.query("INSERT INTO threadflo_hq.todos(id, owner, text, source, source_ref) VALUES (gen_random_uuid(), 'mady', 'Review the result of a job', 'job', gen_random_uuid()::text)");
  await admin.query("INSERT INTO threadflo_hq.chat_notes(id, connection, author, author_label, key, request_sha256, kind, summary, detail) VALUES ($1, NULL, $2, 'mady', 'autosteps1', repeat('a', 64), 'todo', 'A chat writes its own', NULL)", [note, mady.id]);
  await insertChatTodo(app, mady, { note, owner: "advik", text: "A chat writes its own", due: null }); const call = randomUUID(); await admin.query("INSERT INTO threadflo_hq.todos(id, owner, text, source, source_ref) VALUES ($1, 'advik', 'Call the CA', 'slack', gen_random_uuid()::text)", [call]); const before = await get(order);
  const taken = (await Promise.all([claimSteps(app), claimSteps(app)])).flat(); assert.deepEqual(taken.sort(), [order, call].sort(), "two requests never write the same one"); assert.equal(await says(order), "Writing the steps…");
  const writes = async (_rules: string, data: unknown) => { told.push(data as typeof told[number]); return { steps: [{ text: "Ask for a price", place: null, files: null }] }; };
  await writeSteps(app, taken, writes); const after = await get(order); assert.deepEqual([await says(order), after.how!.suggested, after.how!.writing, after.updatedAt === before.updatedAt, after.updatedLabel], ["1 step", true, false, true, null]); assert.deepEqual(told.map(item => item.todo).sort(), ["Call the CA", "Order tags for the pilot"]);
  // What a founder does meanwhile stays, and a failure leaves the button.
  const own = await add("Pack the samples"), reworded = await add("Pack teh boxes"), silent = await add("Book a van"); await writeSteps(app, await claimSteps(app), async (_rules, data) => { const { todo } = data as { todo: string }; if (todo === "Book a van") throw new Error("no answer");
    if (todo === "Pack the samples") await work(own, { do: "steps", steps: [{ text: "My own" }] }); if (todo === "Pack teh boxes") await editTodo(app, mady, { id: reworded, since: (await get(reworded)).updatedAt, fields: { text: "Pack the boxes" } }, people); return { steps: [{ text: "For " + todo }] }; });
  assert.deepEqual([(await get(own)).how!.steps[0].text, (await get(reworded)).how!.steps[0].text, (await get(silent)).how!.steps.length], ["My own", "For Pack the boxes", 0]); await admin.query("UPDATE threadflo_hq.todo_how SET suggested_at=clock_timestamp() - interval '2 minutes' WHERE todo=$1", [silent]); assert.equal(await says(silent), null); assert.deepEqual(await claimSteps(app), []);

  // HQ's AI: a suggestion until a founder accepts it, asked with the to-do's words only, and never over a founder's own steps.
  const mac = await add("Finish HQ on your Mac", "advik"), heard: unknown[] = [], ai = async (_rules: string, data: unknown) => { heard.push(data); return { steps: [{ text: "Update HQ", place: null, files: null }, { text: "Turn on job pickup", place: "hq-work", files: null }] }; };
  await assert.rejects(work(mac, { do: "suggest" }), code("suggest_unset")); await assert.rejects(work(mac, { do: "suggest" }, advik, async () => null), code("suggest_failed")); await work(mac, { do: "suggest" }, advik, ai); assert.equal((heard[0] as { todo: string }).todo, "Finish HQ on your Mac"); assert.deepEqual([await says(mac), (await get(mac)).how!.suggested], ["2 steps", true]);
  const [first] = (await get(mac)).how!.steps; await work(mac, { do: "tick", step: first.id, done: true }); assert.equal((await get(mac)).how!.suggested, false, "ticking one accepts them"); assert.deepEqual([await says(mac), (await get(mac)).how!.steps[1].link], ["Step 2 of 2", "/internal/control-room/map?area=work"]); await assert.rejects(work(mac, { do: "suggest" }, advik, ai), code("entry_changed"));
  await admin.query("INSERT INTO threadflo_hq.todos(id, owner, text, source) SELECT gen_random_uuid(), 'mady', 'n' || n, 'hq' FROM generate_series(1, 60) n"); await admin.query("INSERT INTO threadflo_hq.todo_how(todo, suggested_at) SELECT id, clock_timestamp() FROM threadflo_hq.todos WHERE text ~ '^n[0-9]+$'"); const more = await add("One more"); await assert.rejects(work(more, { do: "suggest" }, mady, ai), code("suggest_limit"));

  assert.deepEqual(await claimSteps(app), [], "the same limit holds for the steps HQ writes by itself");

  // Groups and what done looks like (025): nothing before it is run, then kept beside the to-do without touching the to-do's own copy.
  const tags = await add("Order tags"); assert.equal((await view()).groups, false); await assert.rejects(work(tags, { do: "about", topic: "Pilot" }), code("groups_unstored"));
  await sql("025_todo_groups.sql"); await sql("025_todo_groups.sql"); forgetTodosStored(); assert.equal((await view()).groups, true); const stamp = (await get(tags)).updatedAt;
  await work(tags, { do: "about", topic: " Pilot ", doneWhen: "The tags are at the shop" }); assert.deepEqual([(await get(tags)).how!.topic, (await get(tags)).how!.doneWhen, (await get(tags)).updatedAt === stamp, (await get(tags)).updatedLabel], ["Pilot", "The tags are at the shop", true, null]);
  await work(tags, { do: "about", topic: null }); assert.deepEqual([(await get(tags)).how!.topic, (await get(tags)).how!.doneWhen], [null, "The tags are at the shop"]);
  await assert.rejects(work(tags, { do: "about" }), code("invalid_command")); await assert.rejects(work(tags, { do: "about", topic: "x".repeat(41) }), code("invalid_command")); await assert.rejects(work(tags, { do: "about", doneWhen: "the login is Hunter2024!" }), code("private_text"));
  const asks = await add("Which printer?"); await work(asks, { do: "about", topic: "Pilot" }); assert.equal(await says(asks), "Question", "a question stays a question");
  // HQ's AI is told what done looks like and may pick one of the founders' groups, never a new one.
  await admin.query("DELETE FROM threadflo_hq.todo_how WHERE suggested_at IS NOT NULL AND steps='[]'::jsonb"); const heardNow: any[] = [], picks = (group: string) => async (_rules: string, data: unknown) => { heardNow.push(data); return { steps: [{ text: "Ask for a price", place: null, files: null }], group }; };
  await work(tags, { do: "suggest" }, mady, picks("Pilot")); assert.deepEqual([heardNow[0].doneWhen, heardNow[0].groups, (await get(tags)).how!.topic], ["The tags are at the shop", ["Pilot"], "Pilot"]);
  const loose = await add("Print labels"); await work(loose, { do: "suggest" }, mady, picks("Made up")); assert.equal((await get(loose)).how!.topic, null);
  await describeTodo(app, mady, { id: loose, since: (await get(loose)).updatedAt }, { steps: [{ text: "Print them" }], topic: "Pilot", doneWhen: "Labels are on every piece" }, people); assert.deepEqual([(await get(loose)).how!.topic, (await get(loose)).how!.steps[0].text, (await get(loose)).how!.suggested], ["Pilot", "Print them", false]);

  // A chat writes steps for one that is already there, and the list a chat reads has them.
  const listed = (await openTodos(app))!.find(todo => todo.id === more)!; await describeTodo(app, mady, { id: more, since: listed.updatedAt }, { ask: "steps", steps: [{ text: "Do it" }] }, people); assert.equal((await openTodos(app))!.find(todo => todo.id === more)!.how!.steps[0].text, "Do it");
});
