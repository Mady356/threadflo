import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { jobSize, sizeLimits, sizeLine } from "../lib/living-map/hq-job-size";
import { readSlackEvent } from "../lib/living-map/hq-slack";
import { composeObjective, itemMenu, mentions, outlineOf, plainWords, planBlocks, shortReply, threadLimit } from "../lib/living-map/hq-slack-plans";
import { aboutTodos, dayOf, readTodos, todosSaved } from "../lib/living-map/hq-slack-todos";
import { parseHqCommand } from "../lib/living-map/hq-slack-notes";
import { founderAccount, founderOf } from "../lib/living-map/hq-worker-http";
// @ts-ignore The Mac app is plain JavaScript with no type declarations.
import * as mac from "../hq-mac/size.mjs";

const task = (over: Record<string, unknown> = {}) => ({ component: "module:sales", order: "ordered", files: ["components/map/Legend.tsx"], checks: "static", difficulty: "hard", builder: "claude", reviewer: "codex",
  instructions: "Reword the legend.", ...over });
const plan = (over: Record<string, unknown> = {}) => ({ format: "threadflo-hq-mac/v5-objective/1", base: "a".repeat(40), key: "k", goal: "Reword the legend", objective: "HQ V5: objective\nGoal: x", tasks: [task()],
  boundary: "No merge.", limits: { sessions: "1", tasks: "1", starts: "2", maxStarts: "6", corrections: "2", minutes: "45" }, ...over });

test("HQ's big-or-small hint is the Mac's own rule, for every file of this repository and every odd plan", t => {
  assert.deepEqual({ ...sizeLimits }, { ...mac.sizeLimits });
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).split("\n").filter(Boolean);
  let big = 0, app = 0;
  for (const file of files) {
    const one = plan({ tasks: [task({ files: [file] })] }), mine = jobSize(one);
    assert.deepEqual(mine, { ...mac.jobSize(one), reason: mine.reason }, file);
    if (/^(?:app|lib|components)\/.*\.tsx?$/.test(file)) { app++; big += Number(mine.size === "big"); }
  }
  t.diagnostic(`${big} of ${app} app files (${Math.round(big / app * 100)}%) make a job big`);
  assert.ok(big / app > 0.3 && big / app < 0.7);
  for (const odd of [null, 3, [], {}, plan({ tasks: [] }), plan({ tasks: [null] }), plan({ tasks: [task({ files: [] })] }), plan({ tasks: [task({ files: ["../x"] })] }), plan({ tasks: [task({ builder: "x" })] }), plan({ limits: {} }),
    plan({ limits: { maxStarts: 6 } }), plan({ limits: { maxStarts: "13" } }), plan({ loop: null }), plan({ loop: {} }), plan({ loop: { until: [] } }), plan({ loop: { until: ["test:zoho"] } }), plan({ openModel: null }),
    plan({ tasks: [task({ builder: "cloud" })] }), plan({ tasks: [task(), task(), task()] }), { format: "threadflo-hq-mac/assess/1" }, { format: "threadflo-hq-mac/steward/1" }, { format: "x" }]) {
    assert.equal(jobSize(odd).size, mac.jobSize(odd).size, JSON.stringify(odd));
  }
  assert.equal(jobSize(plan()).size, "small");
  for (const line of [sizeLine(jobSize(plan())), sizeLine(jobSize(null))]) assert.match(line, /The Mac decides/);
});

test("only the founder's own words reach the task, as plain text", () => {
  assert.equal(plainWords("<@U0HQBOT> show <https://x.test|the counts> &amp; ask <@U0ADVIK>\u202e", "U0HQBOT"), "show the counts & ask @someone");
  assert.equal(mentions("hey <@U0HQBOT|hq> x", "U0HQBOT"), true);
  assert.equal(mentions("hey <@U0HQBOT2>", "U0HQBOT"), false);
  assert.equal(mentions("<@U0HQBOT>", null), false);
  for (const yes of ["approve", "Approved!", "ok", "looks good to me", "go ahead", ":+1:", "yaa"]) assert.equal(shortReply(yes), "yes", yes);
  for (const no of ["cancel it", "No.", "stop"]) assert.equal(shortReply(no), "no", no);
  for (const chat of ["thanks", ":tada: :fire:", "…"]) assert.equal(shortReply(chat), "chat", chat);
  for (const real of ["approve but skip part 2", "no invoices please", "stop showing the total", "make it good"]) assert.equal(shortReply(real), null, real);
});

test("a changed task holds the founder's words, the plan they read and their change, and fits what a Mac plans", () => {
  const changes = [{ by: "mady", text: "skip the second part" }, { by: "advik", text: "leave the invoice alone" }];
  assert.equal(composeObjective({ task: "Show counts", changes: [], applied: 0, outline: null }), "Show counts");
  assert.equal(composeObjective({ task: "Show counts", changes: [changes[0]], applied: 0, outline: null }), "Show counts\n\nThe founder added:\n- skip the second part");
  const second = composeObjective({ task: "Show counts", changes, applied: 1, outline: "Part 1 (Sales): a.ts. Do it." })!;
  assert.deepEqual(second.split("\n\n").map(part => part.split("\n")[0]), ["Show counts", "Changes the founder asked for earlier. Keep them:",
    "The plan the founder read for this, shortened and only for reference:", "What the founder now asks to change in the plan above:"]);
  assert.ok(second.endsWith("- leave the invoice alone"));
  const full = composeObjective({ task: "t".repeat(threadLimit.task), changes: [changes[0], { by: "mady", text: "c".repeat(threadLimit.change) }], applied: 1, outline: "o".repeat(1200) })!;
  assert.ok(full.length <= threadLimit.objective && full.includes("c".repeat(threadLimit.change)) && full.includes("t".repeat(threadLimit.task)));
  assert.equal(composeObjective({ task: "t".repeat(850), changes: Array.from({ length: 4 }, () => ({ by: "x", text: "c".repeat(500) })), applied: 0, outline: null }), null);
  assert.match(outlineOf(plan({ tasks: [task(), task({ files: ["b.ts"] })] }))!, /^Part 1 \(.+\): components\/map\/Legend\.tsx\. Reword the legend\.\nPart 2 /);
  assert.equal(outlineOf({ any: "thing" }), null);
});

test("a plan is shown whole or gets no Approve button", () => {
  const whole = planBlocks(plan({ goal: "Show <b> & more" }));
  assert.equal(whole.whole, true);
  const text = JSON.stringify(whole.blocks);
  for (const part of ["Show &lt;b&gt; &amp; more", "components/map/Legend.tsx", "Reword the legend.", "at most 6 agent starts, 45 minutes", "Looks small", "No merge."]) assert.ok(text.includes(part), part);
  for (const over of [{ tasks: [task({ instructions: "Mail meena@shop.example.com" })] }, { tasks: [task({ instructions: "see /Users/mady/x" })] }, { tasks: [task({ instructions: "x".repeat(3000) })] },
    { tasks: [task({ files: ["a`b.ts"] })] }, { boundary: "b".repeat(1900) }, { tasks: Array.from({ length: 4 }, () => task({ files: Array.from({ length: 4 }, (_, i) => "f".repeat(240) + i), instructions: "x".repeat(2000) })) }]) {
    assert.equal(planBlocks(plan(over)).whole, false, JSON.stringify(over).slice(0, 80));
  }
  assert.equal(planBlocks({ something: "else" }).whole, false);
  const menu = itemMenu([...Array.from({ length: 130 }, (_, i) => ({ id: "module:x" + i, name: "Item " + i })), { id: "workflow:a", name: "A" }]) as { option_groups: { options: unknown[] }[] };
  assert.deepEqual(menu.option_groups.map(group => group.options.length).sort((a, b) => a - b), [1, 30, 100]);
});

test("HQ learns its own name only from Slack's signed event, and a founder's account only from the setting", () => {
  const body = (over: object) => ({ type: "event_callback", team_id: "T0THREADFLO", event_id: "EvABCDEFGH", event: { type: "message", channel: "C0HQFOUNDERS", channel_type: "channel", user: "U0MADY", ts: "1766311200.000100", text: "hi" }, ...over });
  const at = { team: "T0THREADFLO", channel: "C0HQFOUNDERS" };
  const bot = (over: object) => { const event = readSlackEvent(body(over), at); return event.kind === "message" ? event.bot : "?"; };
  assert.equal(bot({ authorizations: [{ user_id: "U0HQBOT", is_bot: true }] }), "U0HQBOT");
  for (const none of [{}, { authorizations: [{ user_id: "U0MADY", is_bot: false }] }, { authorizations: "x" }, { authorizations: [{ user_id: "<@x>", is_bot: true }] }]) assert.equal(bot(none), null);
  const saved = { ...process.env };
  const mady = "7fbc33b1-f366-4a14-bd0b-9c21ad1122f7", advik = "85d45fdb-f065-4977-a789-eb0293541122";
  try {
    delete process.env.THREADFLO_HQ_SLACK_FOUNDERS;
    process.env.THREADFLO_OPERATOR_USER_IDS = process.env.THREADFLO_ENGINEERING_FOUNDER_IDS = mady + "," + advik;
    process.env.THREADFLO_HQ_FOUNDER_LABELS = mady + ":mady," + advik + ":advik";
    assert.deepEqual([founderAccount("mady"), founderAccount("advik"), founderAccount("x"), founderOf(mady), founderOf(null)], [mady, advik, null, "mady", null]);
    // Two accounts with one label, a founder who was removed, or no setting: nobody.
    process.env.THREADFLO_HQ_FOUNDER_LABELS = mady + ":mady," + advik + ":mady";
    assert.equal(founderAccount("mady"), null);
    process.env.THREADFLO_HQ_FOUNDER_LABELS = mady + ":mady";
    process.env.THREADFLO_ENGINEERING_FOUNDER_IDS = advik;
    assert.equal(founderAccount("mady"), null);
    delete process.env.THREADFLO_HQ_FOUNDER_LABELS;
    assert.equal(founderAccount("advik"), null);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("012 only adds, and the guide says how it works", () => {
  const migration = readFileSync("supabase/hq/012_slack_threads.sql", "utf8");
  assert.doesNotMatch(migration, /\b(drop table|truncate|delete from|drop column|drop constraint)\b/i);
  assert.doesNotMatch(migration, /grant [^;]*\bdelete\b/i);
  const guide = readFileSync("docs/architecture/hq-slack.md", "utf8");
  for (const word of ["012_slack_threads.sql", "## Tasks", "THREADFLO_HQ_FOUNDER_LABELS", "No new Slack scope"]) assert.ok(guide.includes(word), word);
});

test("a to-do list in Slack is read by rules: whose, what and by when", () => {
  const who = { people: ["maadhavan", "advik"], author: "maadhavan", today: "2026-12-23" };
  // The message a founder really sent, that HQ took for a job.
  const sent = "To do:\nAdvik:\n1. Gameplan\n2. Sales dashboard\n3. Slides\n4. Demo\n5. Website\nMaadhavan\n1. Getting ready for vedansh pilot\n2. Finishing consolidating app and PWA\nadd this to advik and i’s to-do list alongside a deadline of this upcoming friday";
  const list = readTodos(sent, who);
  assert.ok(list && "items" in list);
  assert.deepEqual(list.items.map(item => [item.owner, item.text, item.due]), [...["Gameplan", "Sales dashboard", "Slides", "Demo", "Website"].map(text => ["advik", text, "2026-12-25"]),
    ...["Getting ready for vedansh pilot", "Finishing consolidating app and PWA"].map(text => ["maadhavan", text, "2026-12-25"])]);
  assert.deepEqual(list.skipped, []);
  assert.match(todosSaved(list, "https://hq.example.test"), /^Added 7 to-dos.*\n\*Advik\*\n• Gameplan · due Fri 25 Dec/);
  const one = (text: string) => { const read = readTodos(text, who); return read && "items" in read ? read.items.map(item => [item.owner, item.text, item.due]) : read; };
  assert.deepEqual(one("add call the dyer to Advik's to-do list by tomorrow"), [["advik", "call the dyer", "2026-12-24"]]);
  assert.deepEqual(one("to do: send photos by 2 Jan"), [["maadhavan", "send photos", "2027-01-02"]]);
  assert.deepEqual(one("todo:\nMady: fix the footer\nAdvik: slides due friday"), [["maadhavan", "fix the footer", null], ["advik", "slides", "2026-12-25"]]);
  assert.deepEqual(one("To do:\n- one\n- two\nthanks for this"), [["maadhavan", "one", null], ["maadhavan", "two", null]]);
  assert.match(JSON.stringify(readTodos("To do:\nRavi:\n1. Slides", who)), /whose list “Ravi” is.*Nothing was added/);
  assert.match(JSON.stringify(readTodos("To do:\n1. " + "x".repeat(201), who)), /longer than 200/);
  // Work for a Mac stays work for a Mac.
  for (const text of ["round refunds the same way the invoice does", "fix the total to do rounding", "show received counts"]) assert.equal(aboutTodos(text), false, text);
  assert.equal(readTodos("add this to my to-do list", who), null);
  for (const [words, day] of [["friday", "2026-12-25"], ["this upcoming friday", "2026-12-25"], ["wednesday", "2026-12-30"], ["today", "2026-12-23"], ["25th december", "2026-12-25"], ["dec 1", "2027-12-01"], ["2026-02-30", null], ["31 feb", null]] as const) assert.equal(dayOf(words, "2026-12-23"), day, words);
  assert.deepEqual(parseHqCommand("to do: call the dyer"), { kind: "todo", text: "call the dyer" });
  assert.deepEqual(parseHqCommand("todo call"), { kind: "todo", text: "call" });
});
