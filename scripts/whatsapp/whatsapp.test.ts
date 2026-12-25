// The WhatsApp part: its rules, the real SQL in an in-process Postgres behind the real server code, and the screens in a browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { chromium } from "@playwright/test";
import { apply, look, plan, waLink, workOut, type Action, type Rows } from "../../lib/whatsapp/model";
import { whatsappOn } from "../../lib/whatsapp/release";
import { SAMPLE_ME, sampleRows } from "../../lib/whatsapp/sample";
import { act, mediaUrl, partsFor, readState } from "../../lib/whatsapp/server";

const NOW = Date.parse("2026-12-25T06:00:00Z"), DAY = 86_400_000, id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SHOP = id(1), OTHER = id(2), OWNER = id(3), WORKER = id(4), LEHENGA = id(20);
const owner = { businessId: SHOP, userId: OWNER, role: "owner" as const }, worker = { businessId: SHOP, userId: WORKER, role: "sales" as const };

test("off for everyone unless a business is named", () => {
  assert.equal(whatsappOn(SHOP, undefined), false); assert.equal(whatsappOn(SHOP, "all"), false); assert.equal(whatsappOn("", ""), false); assert.equal(whatsappOn(SHOP, ` ${OTHER}, ${SHOP.toUpperCase()} `), true);
});

test("what a person sees, and what each tap changes", () => {
  let rows: Rows = sampleRows(NOW), n = 0; const see = () => look(rows, SAMPLE_ME, NOW), tap = (a: Action) => { rows = apply(rows, SAMPLE_ME, plan(rows, SAMPLE_ME, a, NOW, () => `n${++n}`)); return see(); };
  let s = see(); assert.deepEqual([s.approve.length, s.answer.length, s.promised.length], [3, 3, 2]); // the promise for Monday waits for Monday
  const [top] = s.more; assert.deepEqual([top.name, top.asked, top.booked, top.waiting, top.mine.length, top.staff], ["Maroon lehenga", 9, 3, 6, 4, 2]); assert.deepEqual(s.quiet.map((d) => d.name), ["Bandhani set", "Organza dupatta"]);
  // A correction is worked out again on the server's side too, and the first reading is kept.
  const fields = s.approve[0].fields!.map((f) => (f.key === "rate" ? { ...f, value: "₹310 a metre" } : f.key === "total" ? { ...f, value: "₹1" } : f));
  s = tap({ do: "approve", id: "purchase", fields }); const kept = rows.items.find((i) => i.id === "purchase")!; assert.equal(kept.status, "approved"); assert.equal(kept.data.fields![2].value, "₹18,600"); assert.equal(kept.data.first![1].value, "₹300 a metre");
  assert.throws(() => tap({ do: "approve", id: "purchase" }), /already dealt with/); assert.throws(() => tap({ do: "approve", id: "order", fields: [] }), /changed since/); assert.throws(() => tap({ do: "approve", id: "anita" }), /nothing to approve/);
  s = tap({ do: "later", id: "ramesh" }); assert.equal(s.promised.length, 1);
  // More of a design: from the last job this person approved for it, once.
  s = tap({ do: "make", design: "maroon" }); tap({ do: "make", design: "maroon" }); const jobs = see().approve.filter((i) => i.design_id === "maroon" && i.kind === "job"); assert.equal(jobs.length, 1); assert.equal(jobs[0].title, "Job for Ramesh: 6 maroon lehengas"); assert.equal(jobs[0].fields!.find((f) => f.label === "Due")!.value, null);
  s = tap({ do: "make", design: "blue" }); assert.equal(s.approve.find((i) => i.design_id === "blue")!.fields![1].value, null, "no karigar is guessed");
  s = tap({ do: "told", ask: top.mine[0].id }); assert.equal(s.more.find((d) => d.id === "maroon")!.mine.length, 3); s = tap({ do: "keep", design: "maroon" }); assert.equal(s.answer.filter((i) => i.source === "demand").length, 3); assert.equal(s.designs[0].mine.length, 0);
  s = tap({ do: "topic", topic: "Cotton sarees", decision: "no" }); assert.ok(!s.topics.some((t) => t.name === "Cotton sarees")); s = tap({ do: "topic", topic: "Lehenga in green", decision: "stock" }); assert.equal(s.topics[0].planned, true);
  s = tap({ do: "repost", design: "bandhani" }); assert.equal(s.quiet.length, 1); s = tap({ do: "hide", design: "organza" }); assert.equal(s.quiet.length, 0);
  assert.throws(() => plan(rows, { id: "me", admin: false }, { do: "part", part: "sales", on: true }, NOW, () => ""), /Only the owner/); assert.throws(() => tap({ do: "chats", ids: ["someone else's"] }), /changed/);
  s = tap({ do: "stop" }); assert.equal(s.linked, false); assert.equal(s.approve.length + s.answer.length, 0); assert.ok(rows.items.every((i) => !i.data.lines && !i.data.photo));
  assert.deepEqual(workOut([{ label: "a", value: "2", key: "quantity" }, { label: "b", value: "3", key: "quantity" }, { label: "r", value: "5", key: "rate" }, { label: "t", value: "9", key: "total" }])[3].value, "9", "several lines are never guessed"); assert.equal(waLink("919800000001", "Hi & bye"), "https://wa.me/919800000001?text=Hi%20%26%20bye");
});

/** The parts of the database client this code uses, over real SQL, as the server's own role. */
function client(pg: PGlite, log: string[], removed: string[]): any {
  const run = async (sql: string, args: unknown[]) => { log.push(sql); try { return { data: (await pg.query(sql, args)).rows as any[], error: null }; } catch (error) { return { data: null, error }; } };
  const json = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v);
  return {
    from(table: string) {
      const args: unknown[] = [], where: string[] = []; let cols = "*", tail = "", verb = "select", values: any, conflict = "", one = false; const p = (v: unknown) => `$${args.push(json(v))}`;
      const q: any = { select: (c: string) => { cols = c; return q; }, insert: (v: any) => { verb = "insert"; values = v; return q; }, update: (v: any) => { verb = "update"; values = v; return q; }, upsert: (v: any, o: any) => { verb = "insert"; values = v; conflict = o.onConflict; return q; },
        eq: (c: string, v: unknown) => { where.push(`${c} = ${p(v)}`); return q; }, neq: (c: string, v: unknown) => { where.push(`${c} <> ${p(v)}`); return q; }, gte: (c: string, v: unknown) => { where.push(`${c} >= ${p(v)}`); return q; }, lt: (c: string, v: unknown) => { where.push(`${c} < ${p(v)}`); return q; }, in: (c: string, v: unknown[]) => { where.push(`${c}::text = any(${p(v)}::text[])`); return q; }, match: (m: object) => { for (const [c, v] of Object.entries(m)) q.eq(c, v); return q; },
        order: (c: string, o?: any) => { tail = ` order by ${c}${o?.ascending === false ? " desc" : ""}`; return q; }, limit: (n: number) => { tail += ` limit ${n}`; return q; }, maybeSingle: () => { one = true; return q; },
        then: (ok: any, no: any) => { const names: string[] = values ? Object.keys(values) : [], cond = () => (where.length ? ` where ${where.join(" and ")}` : "");
          const sql = verb === "select" ? `select ${cols} from ${table}${cond()}${tail}` : verb === "update" ? `update ${table} set ${names.map((k) => `${k} = ${p(values[k])}`).join(", ")}${cond()} returning ${cols}` : `insert into ${table}(${names.join(",")}) values(${names.map((k) => p(values[k])).join(",")})${conflict ? ` on conflict(${conflict}) do update set ${names.map((k) => `${k} = excluded.${k}`).join(", ")}` : ""} returning ${cols}`;
          return run(sql, args).then((r) => (one && r.data ? { data: r.data[0] ?? null, error: null } : r)).then((r) => (r.data ? { ...r, data: JSON.parse(JSON.stringify(r.data)) } : r)).then(ok, no); } };
      return q;
    },
    rpc: async (name: string, a: object) => { const keys = Object.keys(a), r = await run(`select * from ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")})`, Object.values(a)); return r.data ? { data: r.data.map((x) => x[name]), error: null } : r; },
    storage: { from: () => ({ remove: async (f: string[]) => { removed.push(...f); return { error: null }; }, createSignedUrl: async (f: string) => ({ data: { signedUrl: `https://files.test/${f}` }, error: null }) }) },
  };
}
async function shop() {
  const pg = new PGlite(), log: string[] = [], removed: string[] = [], at = (days: number) => new Date(NOW - days * DAY).toISOString();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated, service_role; create schema auth; create table auth.users(id uuid primary key); create table businesses(id uuid primary key);
    insert into auth.users values('${OWNER}'),('${WORKER}'); insert into businesses values('${SHOP}'),('${OTHER}');`);
  await pg.exec(readFileSync("supabase/migrations/20261225200000_whatsapp_part.sql", "utf8"));
  await pg.exec(`insert into whatsapp_links(business_id,user_id,status) values('${SHOP}','${OWNER}','linked'),('${SHOP}','${WORKER}','linked'),('${OTHER}','${WORKER}','linked');
    insert into whatsapp_chats(business_id,user_id,name,role,chosen) values('${SHOP}','${OWNER}','Kiran Fabrics','supplier',true),('${SHOP}','${WORKER}','SECRET friend','buyer',true);
    insert into whatsapp_designs(id,business_id,name,photo,posted_at) values('${LEHENGA}','${SHOP}','Maroon lehenga','shop/lehenga.jpg','${at(20)}'),('${id(21)}','${SHOP}','Old saree',null,'${at(60)}'),('${id(22)}','${OTHER}','Not this shop',null,'${at(60)}');
    insert into whatsapp_items(id,business_id,user_id,kind,person,role,said_at,data) values('${id(30)}','${SHOP}','${OWNER}','purchase','Kiran Fabrics','supplier','${at(0)}','{"title":"Purchase","source":"chat","photo":"me/bill.jpg","lines":[{"who":"You","text":"bhej do"}],"fields":[]}'),
     ('${id(31)}','${SHOP}','${WORKER}','order','SECRET buyer','buyer','${at(0)}','{"title":"SECRET order","source":"voice_note","voice":{"file":"w/voice.ogg","seconds":4}}');
    insert into whatsapp_asks(business_id,user_id,design_id,person_key,person,phone,words,asked_at,booked) values('${SHOP}','${OWNER}','${LEHENGA}','k1','Meera','919800000001','Is it there?','${at(1)}',false),
     ('${SHOP}','${WORKER}','${LEHENGA}','k2','SECRET buyer','919800000002','SECRET words','${at(2)}',false),('${SHOP}','${WORKER}','${LEHENGA}','k1','SECRET same buyer','919800000001','SECRET','${at(2)}',false),('${SHOP}','${WORKER}','${LEHENGA}','k3','SECRET booked','919800000003',null,'${at(2)}',true),
     ('${SHOP}','${WORKER}','${id(21)}','k2','SECRET buyer','919800000002','SECRET old','${at(30)}',false);`);
  await pg.exec("set role service_role");
  return { pg, log, removed, db: client(pg, log, removed) };
}

test("the owner never receives a worker's chats, items or buyers' names, and the shop's counts are right", async () => {
  const { pg, log, db } = await shop(), state = await readState(owner, NOW, db), sent = JSON.stringify(state);
  assert.doesNotMatch(sent, /SECRET|919800000002|919800000003|"k1"|"k2"|person_key|user_id/); assert.ok(!log.some((sql) => /from whatsapp_asks/.test(sql) && /words/.test(sql) && !/user_id = /.test(sql)), "names and words are only ever asked for with the person's own id");
  const [d] = state.more; assert.deepEqual([d.asked, d.booked, d.waiting, d.mine.length, d.staff], [3, 1, 2, 1, 1]); assert.equal(state.quiet.length, 0, "asked about a month ago is not 'nobody asked'"); assert.equal(state.inShop, 2); assert.equal(state.designs.length, 2);
  assert.equal(state.approve[0].photo, `/api/whatsapp/media/${id(30)}?kind=photo`); assert.equal(await mediaUrl(owner, id(30), "photo", db), "https://files.test/me/bill.jpg"); assert.equal(await mediaUrl(worker, LEHENGA, "design", db), "https://files.test/shop/lehenga.jpg");
  await assert.rejects(mediaUrl(owner, id(31), "voice", db), /Not found/); await assert.rejects(act(owner, { do: "approve", id: id(31) }, NOW, db), /already dealt with/);
  for (const role of ["anon", "authenticated"]) for (const t of ["whatsapp_items", "whatsapp_asks", "whatsapp_chats"]) { await pg.exec(`reset role; set role ${role}`); await assert.rejects(pg.query(`select * from ${t}`), /permission denied/); }
});

test("back in stock reaches a worker's own Home, and stopping deletes the chats but not the record", async () => {
  const { pg, removed, db } = await shop(); let s = await act(owner, { do: "back", design: LEHENGA }, NOW, db); assert.equal(s.more[0].staff, 0); assert.doesNotMatch(JSON.stringify(s), /SECRET/);
  await act(owner, { do: "back", design: LEHENGA }, NOW, db); const told = (await readState(worker, NOW, db)).answer; assert.equal(told.length, 1, "once, and not for the buyer the owner also talks to"); assert.match(told[0].title, /^Tell SECRET buyer: Maroon lehenga is back$/);
  s = await act(owner, { do: "keep", design: LEHENGA }, NOW, db); assert.equal(s.answer[0].title, "Tell Meera the maroon lehenga is back");
  assert.deepEqual(await partsFor(SHOP, db), { purchase: true, production: true, sales: true }); s = await act(owner, { do: "part", part: "sales", on: false }, NOW, db); assert.equal((await partsFor(SHOP, db)).sales, false); await assert.rejects(act(worker, { do: "part", part: "sales", on: true }, NOW, db), /Only the owner/);
  await act(owner, { do: "approve", id: id(30) }, NOW, db); s = await act(owner, { do: "stop" }, NOW, db); assert.equal(s.linked, false); assert.equal(s.chats.length, 0); assert.deepEqual(removed, ["me/bill.jpg"]);
  const left = (await pg.query(`select status, data from whatsapp_items where user_id='${OWNER}'`)).rows as any[]; assert.equal(left.length, 1); assert.equal(left[0].status, "approved"); assert.ok(!left[0].data.lines && !left[0].data.photo);
  assert.deepEqual((await pg.query(`select person, phone, words from whatsapp_asks where user_id='${OWNER}'`)).rows, [{ person: null, phone: null, words: null }]); assert.equal((await pg.query(`select 1 from whatsapp_items where user_id='${WORKER}'`)).rows.length, 2, "nobody else's is touched");
});

test("the screens work on a phone: approve, correct, answer, tell buyers, stop", async () => {
  // @ts-ignore -- a plain script
  const { samplePage } = await import("./sample-page.mjs"); const html = await samplePage();
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" })).catch(async () => (await import("node:module")).createRequire("/")("playwright").chromium.launch() as ReturnType<typeof chromium.launch>);
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 } }), errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(`window.waNow=${NOW};window.opened=[];window.open=u=>{window.opened.push(u);return null}`);
    // Written to the page by the browser itself, so the script above runs first.
    await page.route("http://sample.test/", (r) => r.fulfill({ contentType: "text/html", body: html })); await page.goto("http://sample.test/");
    const press = (name: string | RegExp) => page.getByRole("button", { name }).first().click(), title = (text: string | RegExp) => page.getByRole("heading", { level: 1, name: text }).waitFor({ timeout: 5000 }), tab = (name: string) => page.getByRole("navigation").getByText(name, { exact: true }).click();
    const fits = async () => assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "nothing runs off the side");
    await title("3 to approve, 3 to answer, 2 promises"); await fits(); await press(/Purchase from Kiran/); await press("Not right"); await page.getByLabel("Rate").fill("₹310 a metre"); await page.getByText("₹18,600").waitFor(); await fits(); await press("Save and approve");
    await title("Order for Meera: 4 maroon lehengas"); await page.getByText("Not said yet").waitFor(); await press("Approve order"); await press("Approve job"); await title("3 to answer, 2 promises");
    await press(/Anita asked/); await page.getByLabel("Your reply").fill("₹1,450 each"); await press("Open in WhatsApp"); assert.deepEqual(await page.evaluate("opened"), [`https://wa.me/910000000000?text=${encodeURIComponent("₹1,450 each")}`]); await press("I sent it"); await title(/Riya asked/); await press("Back");
    await tab("Demand"); await title("6 buyers are waiting for the maroon lehenga"); await fits(); await press(/Maroon lehenga/); await press("See who is waiting"); await page.getByText("2 more asked through your staff").waitFor(); await press("It’s back in stock"); await title("Back in stock. 4 buyers to tell."); await press("Tell Meera in WhatsApp"); await title("Back in stock. 3 buyers to tell."); await press("Later, keep them on Home"); await title(/5 to answer/);
    await tab("More"); await press(/Stop reading my WhatsApp/); await press("Stop reading"); await tab("Home"); await title("Before you link your number"); const link = page.getByRole("button", { name: "Link my number" }); await link.click(); await page.getByText(/still being tested/).waitFor(); await fits();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
