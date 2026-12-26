// npm run test:instagram. The real SQL in an in-process Postgres behind the real server code; a stand-in answers for Meta.
// Every name and number is made up. Nothing here reaches Instagram.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import sharp from "sharp";
import { InstagramError, loginUrl } from "../../lib/instagram/graph";
import { cleanPhoto, fitPhoto, frameFor } from "../../lib/instagram/media";
import { captionProblem, kindsFor, leftWords, WINDOW, type InstagramChange } from "../../lib/instagram/model";
import { makeReel, reelSeconds } from "../../lib/instagram/reel";
import { instagramConfig, instagramOn, instagramReplyOn } from "../../lib/instagram/release";
import { challenge, messagesIn, signed } from "../../lib/instagram/webhook";
import { addPhoto, advance, ALLOWED, BUCKET, changeInstagram, connect, readInstagram, readThread, receive, tidyUp, type World } from "../../lib/server/instagram";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, SHOP = id(1), OTHER = id(2), OWNER = id(3), ACCOUNT = "17841400000000001", SECOND = "17841400000000002", ANITA = "5550000000001", RAVI = "5550000000002";
const who = { businessId: SHOP, userId: OWNER }, START = Date.parse("2026-12-26T06:00:00Z"), HOUR = 3_600_000, DAY = 24 * HOUR;
Object.assign(process.env, { THREADFLO_INSTAGRAM: `${SHOP},${OTHER}`, THREADFLO_INSTAGRAM_REPLY: "", INSTAGRAM_APP_ID: "1000", INSTAGRAM_APP_SECRET: "app-secret", INSTAGRAM_LOGIN_CONFIG_ID: "77", INSTAGRAM_REDIRECT_URI: "https://app.example/cb", INSTAGRAM_WEBHOOK_VERIFY_TOKEN: "verify-me", INSTAGRAM_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"), THREADFLO_FFMPEG: "ffmpeg" });

test("off for everyone unless a business is named, and answering needs a second yes", () => {
  assert.equal(instagramOn(SHOP, undefined), instagramOn(SHOP)); assert.equal(instagramOn(SHOP, ""), false); assert.equal(instagramOn(SHOP, "all"), false); assert.equal(instagramOn("", ""), false); assert.equal(instagramOn(SHOP, ` ${OTHER}, ${SHOP.toUpperCase()}`), true);
  assert.equal(instagramReplyOn(SHOP, "", SHOP), false); assert.equal(instagramReplyOn(SHOP, SHOP, ""), false); assert.equal(instagramReplyOn(SHOP, SHOP, SHOP), true);
  assert.equal(instagramConfig({} as NodeJS.ProcessEnv).configured, false);
});
test("the words, the 24 hours and what can be made", () => {
  assert.equal(leftWords(5.5 * HOUR), "5 hours left"); assert.equal(leftWords(HOUR), "1 hour left"); assert.equal(leftWords(90_000), "1 minute left"); assert.equal(leftWords(0), "24 hours have passed"); assert.equal(WINDOW, DAY);
  assert.equal(captionProblem("ठीक है #saree"), ""); assert.match(captionProblem("x".repeat(2201)), /under 2,200/); assert.match(captionProblem("#a ".repeat(31)), /30 hashtags/); assert.match(captionProblem("@a ".repeat(21)), /20 mentions/);
  assert.deepEqual(kindsFor(1, false, true), ["post", "story"]); assert.deepEqual(kindsFor(3, false, true), ["post", "slideshow"]); assert.deepEqual(kindsFor(3, false, false), ["post"]); assert.deepEqual(kindsFor(0, true, false), ["reel", "story"]); assert.deepEqual(kindsFor(11, false, true), []); assert.deepEqual(kindsFor(0, false, true), []);
});
test("only Meta's own bytes are read", () => {
  const raw = Buffer.from('{"object":"instagram"}'), sign = (b: Buffer, s = "app-secret") => `sha256=${createHmac("sha256", s).update(b).digest("hex")}`;
  assert.equal(signed(raw, sign(raw), "app-secret"), true); assert.equal(signed(Buffer.from(`${raw} `), sign(raw), "app-secret"), false); assert.equal(signed(raw, sign(raw, "x"), "app-secret"), false); assert.equal(signed(raw, null, "app-secret"), false); assert.equal(signed(raw, sign(raw, ""), ""), false);
  const q = (t: string, mode = "subscribe") => new URLSearchParams({ "hub.mode": mode, "hub.verify_token": t, "hub.challenge": "1158201444" });
  assert.equal(challenge(q("verify-me"), "verify-me"), "1158201444"); assert.equal(challenge(q("wrong"), "verify-me"), null); assert.equal(challenge(q(""), ""), null); assert.equal(challenge(q("verify-me", "x"), "verify-me"), null);
});
const envelope = (messaging: unknown[], account = ACCOUNT) => ({ object: "instagram", entry: [{ id: account, time: START, messaging }] });
const said = (mid: string, buyer: string, text: string, at = START, more: object = {}) => ({ sender: { id: buyer }, recipient: { id: ACCOUNT }, timestamp: at, message: { mid, text, ...more } });
test("each kind of message is understood, and the rest is left alone", () => {
  const one = (m: object) => messagesIn(envelope([{ sender: { id: ANITA }, recipient: { id: ACCOUNT }, timestamp: START, message: { mid: "m", ...m } }]))[0] as any, with_ = (type: string, url?: string) => one({ attachments: [{ type, payload: url ? { url } : {} }] });
  assert.deepEqual(["image", "video", "audio", "file", "ig_reel", "ephemeral", "newthing"].map((t) => with_(t).kind), ["photo", "video", "voice", "file", "reel", "once", "other"]);
  assert.deepEqual(with_("share", "https://www.instagram.com/p/x").about, { share: "https://www.instagram.com/p/x" }); assert.equal(with_("share", "javascript:alert(1)").about, null);
  assert.deepEqual([one({ text: "price?", reply_to: { story: { id: "9", url: "https://cdn.example/s" } } })].map((m) => [m.kind, m.about.story.id])[0], ["story_reply", "9"]); assert.equal(one({ text: "hi", referral: { ad_id: "42" } }).about.ad, "42");
  const echo = messagesIn(envelope([{ sender: { id: ACCOUNT }, recipient: { id: ANITA }, timestamp: START, message: { mid: "e", text: "Yes", is_echo: true } }]))[0] as any; assert.equal(echo.own, true); assert.equal(echo.buyer, ANITA);
  assert.equal(messagesIn(envelope([{ sender: { id: ANITA }, recipient: { id: ACCOUNT }, timestamp: START, reaction: { mid: "m", action: "react" } }, { sender: { id: ANITA }, read: { mid: "m" } }, null as any])).length, 0);
  for (const bad of [null, {}, { object: "page", entry: [] }, { object: "instagram", entry: "x" }, { object: "instagram", entry: [null, { id: "abc", messaging: [] }] }]) assert.deepEqual(messagesIn(bad), []);
});

/** The parts of the database client this code uses, over real SQL, as the server's own role. */
function client(pg: PGlite, files: Map<string, Buffer>): any {
  const run = async (sql: string, args: unknown[]) => { try { return { data: JSON.parse(JSON.stringify((await pg.query(sql, args)).rows)) as any[], error: null }; } catch (error) { return { data: null, error }; } };
  const v = (x: unknown, c: string) => (x !== null && typeof x === "object" && !["files", "scopes"].includes(c) ? JSON.stringify(x) : x);
  return {
    from(table: string) {
      const args: unknown[] = [], where: string[] = []; let cols = "*", tail = "", verb = "select", values: any, conflict = "", one = false; const p = (x: unknown) => `$${args.push(x)}`;
      const q: any = { select: (c = "*") => { cols = c; return q; }, insert: (x: any) => { verb = "insert"; values = x; return q; }, update: (x: any) => { verb = "update"; values = x; return q; }, upsert: (x: any, o: any) => { verb = "insert"; values = x; conflict = o.onConflict; return q; }, delete: () => { verb = "delete"; return q; },
        eq: (c: string, x: unknown) => { where.push(`${c} = ${p(x)}`); return q; }, neq: (c: string, x: unknown) => { where.push(`${c} <> ${p(x)}`); return q; }, lt: (c: string, x: unknown) => { where.push(`${c} < ${p(x)}`); return q; }, gte: (c: string, x: unknown) => { where.push(`${c} >= ${p(x)}`); return q; }, is: (c: string) => { where.push(`${c} is null`); return q; }, in: (c: string, x: unknown[]) => { where.push(`${c}::text = any(${p(x)}::text[])`); return q; },
        order: (c: string, o?: any) => { tail = ` order by ${c}${o?.ascending === false ? " desc" : ""}`; return q; }, limit: (n: number) => { tail += ` limit ${n}`; return q; }, maybeSingle: () => { one = true; return q; },
        then: (ok: any, no: any) => { const names = values ? Object.keys(values) : [], cond = where.length ? ` where ${where.join(" and ")}` : "";
          const sql = verb === "select" ? `select ${cols} from ${table}${cond}${tail}` : verb === "delete" ? `delete from ${table}${cond} returning ${cols}` : verb === "update" ? `update ${table} set ${names.map((k) => `${k} = ${p(v(values[k], k))}`).join(", ")}${cond} returning ${cols}` : `insert into ${table}(${names.join(",")}) values(${names.map((k) => p(v(values[k], k))).join(",")})${conflict ? ` on conflict(${conflict}) do update set ${names.map((k) => `${k} = excluded.${k}`).join(", ")}` : ""} returning ${cols}`;
          return run(sql, args).then((r) => (one && r.data ? { data: r.data[0] ?? null, error: null } : r)).then(ok, no); } };
      return q;
    },
    rpc: async (name: string, a: object) => { const keys = Object.keys(a), r = await run(`select ${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")}) r`, Object.values(a).map((x) => v(x, ""))); return r.data ? { data: r.data[0].r, error: null } : r; },
    storage: { from: (b: string) => { assert.equal(b, BUCKET); return {
      upload: async (path: string, bytes: Buffer) => { files.set(path, bytes); return { error: null }; }, remove: async (all: string[]) => { all.forEach((f) => files.delete(f)); return { error: null }; }, createSignedUrl: async (path: string, seconds: number) => { assert.equal(seconds, 3600); return files.has(path) ? { data: { signedUrl: `https://files.test/${path}?token=t` }, error: null } : { data: null, error: {} }; },
      createSignedUploadUrl: async (path: string) => ({ data: { token: "up", path }, error: null }), info: async (path: string) => (files.has(path) ? { data: { size: files.get(path)!.length }, error: null } : { data: null, error: {} }), download: async (path: string) => (files.has(path) ? { data: new Blob([new Uint8Array(files.get(path)!)]), error: null } : { data: null, error: {} }),
    }; } },
  };
}
type Call = { method: string; path: string; q: URLSearchParams; body: any };
async function shop() {
  const pg = new PGlite(), files = new Map<string, Buffer>();
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role; create table businesses(id uuid primary key);
    create schema storage; create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]); create table storage.objects(bucket_id text); alter table storage.objects enable row level security; insert into businesses values('${SHOP}'),('${OTHER}');`);
  await pg.exec(readFileSync("supabase/migrations/20261226100000_instagram.sql", "utf8")); await pg.exec("grant select on businesses to service_role; set role service_role");
  const calls: Call[] = [], clock = { t: START };
  const meta = { scopes: [...ALLOWED] as string[], app: "1000", shared: [{ id: ACCOUNT, username: "madeup.sarees" }] as object[], states: [] as string[], publish: "ok" as string, media: "ok" as string, dead: false }; let n = 0;
  const http = (async (input: URL | string, init: any = {}) => {
    const u = new URL(String(input)), path = u.pathname.replace("/v27.0/", ""), body = init.body ? JSON.parse(init.body) : null, method = init.method ?? "GET"; calls.push({ method, path, q: u.searchParams, body });
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status }), no = (code: number, sub = 0, status = 400) => ok({ error: { code, error_subcode: sub, message: "SECRET META TEXT" } }, status);
    if (path === "oauth/access_token") return u.searchParams.get("code") === "good" ? ok({ access_token: "TOKEN-1234567890" }) : no(100); if (path === "debug_token") return ok({ data: { is_valid: true, app_id: meta.app, scopes: meta.scopes, expires_at: 0 } });
    assert.equal(init.headers.authorization, "Bearer TOKEN-1234567890"); assert.equal(u.searchParams.get("appsecret_proof"), createHmac("sha256", "app-secret").update("TOKEN-1234567890").digest("hex"));
    if (meta.dead) return no(190, 0, 401);
    if (path === "me/assigned_instagram_accounts") return ok({ data: meta.shared }); if (path === "me") return ok({ client_business_id: "900" }); if (path.endsWith("/subscribed_apps") || path === "me/permissions") return ok({ success: true });
    if (path.endsWith("/conversations")) return ok({ data: [{ id: "t_1" }] }); if (path === "t_1") return ok({ messages: { data: [{ id: "old1", created_time: new Date(clock.t - 2 * DAY).toISOString(), message: "Do you ship to Surat?", from: { id: RAVI, username: "ravi.k" }, to: { data: [{ id: ACCOUNT }] } }, { id: "old0", created_time: new Date(clock.t - 40 * DAY).toISOString(), message: "too old", from: { id: RAVI } }] } });
    if (path === ANITA) return ok({ username: "anita.m", name: "Anita" }); if (path === RAVI) return no(230);
    if (path.endsWith("/messages")) { if (meta.publish === "silent") throw Error("cut"); return ok({ message_id: "sent-1" }); }
    if (path.endsWith("/media")) { if (meta.media === "down") return no(2, 0, 500); if (meta.media === "refused") return no(36003, 2207009); return ok({ id: String(18000000 + ++n) }); }
    if (path.endsWith("/media_publish")) { if (meta.publish === "silent") throw Error("cut"); if (meta.publish === "down") return no(1, 0, 500); if (meta.publish === "full") return no(9, 2207042); if (meta.publish === "early") { meta.publish = "ok"; return no(9007, 2207027); } return ok({ id: "17900000000000001" }); }
    if (path === "17900000000000001") return ok({ permalink: "https://www.instagram.com/p/made-up/" }); if (/^1800\d+$/.test(path)) { const s = meta.states.shift() ?? "FINISHED"; return ok({ status_code: s, status: s === "ERROR" ? "Error: 2207026" : "" }); }
    throw Error(`unexpected ${method} ${path}`);
  }) as typeof fetch;
  const w: World = { db: client(pg, files), http, now: () => clock.t, wait: async (ms) => { clock.t += ms; }, reel: async (_f, p) => Buffer.from(`video of ${p.length}`) };
  return { pg, w, files, calls, clock, meta, made: (end: string) => calls.filter((c) => c.path.endsWith(end) && c.method === "POST"), rows: async (sql: string) => (await pg.query(sql)).rows as any[], change: (c: InstagramChange) => changeInstagram(w, who, c), view: () => readInstagram(w, SHOP) };
}
const picture = (wide = 900, tall = 1200, colour = "#7a1f2b") => sharp({ create: { width: wide, height: tall, channels: 3, background: colour } }).withExif({ IFD0: { Copyright: "PRIVATE-NOTE" } }).jpeg().toBuffer();

test("connecting: only what was asked for, one account for one business, and the token stays shut away", async () => {
  const s = await shop(); assert.equal((await s.view()).state, "not_connected"); const url = new URL(loginUrl(instagramConfig(), "st")); assert.equal(url.searchParams.get("config_id"), "77"); assert.equal(url.searchParams.get("state"), "st");
  await assert.rejects(connect(s.w, who, "bad"), /not completed/);
  s.meta.scopes = [...ALLOWED, "ads_management"]; await assert.rejects(connect(s.w, who, "good"), (e: InstagramError) => e.code === "extra_permissions"); assert.ok(s.calls.some((c) => c.path === "me/permissions" && c.method === "DELETE"), "handed back"); assert.equal((await s.view()).state, "not_connected");
  s.meta.scopes = ["instagram_basic"]; await assert.rejects(connect(s.w, who, "good"), (e: InstagramError) => e.code === "missing_permissions"); s.meta.scopes = [...ALLOWED]; s.meta.app = "2"; await assert.rejects(connect(s.w, who, "good"), (e: InstagramError) => e.code === "not_ours"); s.meta.app = "1000";
  await connect(s.w, who, "good"); let v = await s.view(); assert.equal(v.state, "connected"); assert.equal(v.listening, true); assert.equal(v.account!.username, "madeup.sarees"); assert.equal(s.made(`${ACCOUNT}/subscribed_apps`)[0].q.get("subscribed_fields"), "messages");
  assert.ok(!JSON.stringify(v).includes("TOKEN-")); assert.ok(!(await s.rows("select token_ciphertext t from instagram_accounts"))[0].t.includes("TOKEN-"));
  await assert.rejects(connect(s.w, { businessId: OTHER, userId: id(4) }, "good"), (e: InstagramError) => e.code === "taken");
  await receive(s.w, messagesIn(envelope([said("m1", ANITA, "Price?")]))); await connect(s.w, who, "good"); assert.equal((await s.view()).waiting.length, 1, "the same account again keeps its chats");
  s.meta.shared = [{ id: SECOND, username: "two" }, { id: "17841400000000003", username: "three" }]; await connect(s.w, who, "good"); v = await s.view(); assert.equal(v.state, "choose"); assert.equal((await s.rows("select 1 from instagram_messages")).length, 0, "another account does not inherit them");
  await assert.rejects(s.change({ do: "choose", account: ACCOUNT }), /accounts you shared/); await s.change({ do: "choose", account: SECOND }); assert.equal((await s.view()).account!.username, "two");
  await s.pg.exec("reset role; set role authenticated"); await assert.rejects(s.pg.query("select * from instagram_messages"), /permission denied/); await assert.rejects(s.pg.query("select public.instagram_unsent(null,null,null,null)"), /permission denied/);
});

test("messages: kept once, in order, for the right shop, and gone when they should be", async () => {
  const s = await shop(); await connect(s.w, who, "good"); const get = (...m: object[]) => receive(s.w, messagesIn(envelope(m)));
  assert.deepEqual(await get(said("m1", ANITA, "Is the maroon one there?", START - 3 * HOUR)), [SHOP]); assert.deepEqual(await get(said("m1", ANITA, "Is the maroon one there?", START - 3 * HOUR)), [], "sent twice, kept once");
  await tidyUp(s.w, [SHOP]); let v = await s.view(); assert.deepEqual([v.waiting[0].name, v.waiting[0].last, leftWords(v.waiting[0].left)], ["@anita.m", "Is the maroon one there?", "21 hours left"]);
  await get(said("m0", ANITA, "Hello", START - 5 * HOUR)); assert.equal((await s.view()).waiting[0].last, "Is the maroon one there?", "an older one arriving late does not replace it");
  const own = { sender: { id: ACCOUNT }, recipient: { id: ANITA }, timestamp: START - 2 * HOUR, message: { mid: "e1", text: "Yes", is_echo: true } }; await get(own); assert.equal((await s.view()).waiting.length, 0, "answered in Instagram");
  await get(said("m2", ANITA, "Great, keep it", START - HOUR)); const { id: buyer } = (await s.view()).waiting[0]; assert.deepEqual((await readThread(s.w, SHOP, buyer)).lines.map((l) => [l.own, l.text]), [[false, "Hello"], [false, "Is the maroon one there?"], [true, "Yes"], [false, "Great, keep it"]]); await assert.rejects(readThread(s.w, OTHER, buyer), /no longer kept/);
  // Taken back: the words go, the row before it does not come back as waiting, and a late copy cannot return.
  await get({ sender: { id: ANITA }, recipient: { id: ACCOUNT }, timestamp: START, message: { mid: "m2", is_deleted: true } }); assert.equal((await s.view()).waiting.length, 0); await get(said("m2", ANITA, "Great, keep it", START - HOUR)); assert.ok(!JSON.stringify(await s.rows("select * from instagram_messages")).includes("keep it")); assert.ok(!JSON.stringify(await s.rows("select * from instagram_buyers")).includes("keep it"));
  await get({ sender: { id: RAVI }, recipient: { id: ACCOUNT }, timestamp: START, message: { mid: "x9", is_deleted: true } }, said("x9", RAVI, "wrong chat")); assert.ok(!(await s.view()).waiting.some((x) => x.last.includes("wrong")), "taken back before it arrived");
  await get(said("m3", ANITA, "Thanks!", START)); await s.change({ do: "done", buyer }); assert.equal((await s.view()).waiting.length, 0); s.clock.t += 1000; await get(said("m4", ANITA, "And in green?", s.clock.t)); assert.equal((await s.view()).waiting.length, 1);
  assert.deepEqual(await receive(s.w, messagesIn(envelope([said("z", ANITA, "x")], SECOND))), [], "an account nobody connected");
  await s.change({ do: "history" }); v = await s.view(); assert.deepEqual(v.waiting.map((x) => [x.name, x.left > 0]), [["@anita.m", true], ["@ravi.k", false]]); assert.ok(!JSON.stringify(await s.rows("select * from instagram_messages")).includes("too old"));
  await s.change({ do: "pause" }); await get(said("m5", ANITA, "while stopped", s.clock.t)); assert.ok(!JSON.stringify(await s.rows("select * from instagram_messages")).includes("while stopped"));
  await get({ sender: { id: ANITA }, recipient: { id: ACCOUNT }, timestamp: s.clock.t, message: { mid: "m4", is_deleted: true } }); assert.ok(!JSON.stringify(await s.rows("select * from instagram_messages")).includes("in green"), "taking back works while stopped");
  await s.change({ do: "resume" }); assert.equal((await s.view()).listening, true); s.clock.t += 31 * DAY; await tidyUp(s.w, []); assert.equal((await s.rows("select 1 from instagram_messages union all select 1 from instagram_buyers")).length, 0, "30 days");
});

test("answering: only with the switch, only within 24 hours, never twice", async () => {
  const s = await shop(); await connect(s.w, who, "good"); await receive(s.w, messagesIn(envelope([said("m1", ANITA, "Price?")]))); const buyer = (await s.view()).waiting[0].id, reply = (text = "₹4,500") => s.change({ do: "reply", buyer, text });
  await assert.rejects(reply(), /Answer in the Instagram app/); assert.equal(s.made("/messages").length, 0); process.env.THREADFLO_INSTAGRAM_REPLY = SHOP;
  try {
    await assert.rejects(reply("क".repeat(400)), /shorter/); s.meta.publish = "silent"; await assert.rejects(reply(), (e: InstagramError) => e.how === "unsure"); assert.equal(s.made("/messages").length, 1, "not sent again by itself"); s.meta.publish = "ok";
    await reply(); assert.deepEqual(s.made("/messages")[1].body, { recipient: { id: ANITA }, message: { text: "₹4,500" } }); assert.equal((await s.view()).waiting.length, 0);
    await receive(s.w, messagesIn(envelope([{ sender: { id: ACCOUNT }, recipient: { id: ANITA }, timestamp: START, message: { mid: "sent-1", text: "₹4,500", is_echo: true } }]))); assert.equal((await readThread(s.w, SHOP, buyer)).lines.length, 2);
    s.clock.t += DAY; await assert.rejects(reply(), /24 hours/); assert.equal(s.made("/messages").length, 2);
  } finally { process.env.THREADFLO_INSTAGRAM_REPLY = ""; }
});

test("posting: photos, a carousel, a story and a reel, each asked for the way Meta says", async () => {
  const s = await shop(); await connect(s.w, who, "good");
  const up = async (n: number, kind: "post" | "story" | "slideshow", caption = "Maroon saree") => { let post: string | undefined; for (let i = 0; i < n; i++) post = (await addPhoto(s.w, who, await picture(), post)).id; await s.change({ do: "post", id: post!, kind, caption }); const from = s.calls.length; await advance(s.w, SHOP, post!); return s.calls.slice(from).filter((c) => c.path.endsWith("/media")).map((c) => c.body); };
  const [single] = await up(1, "post"); assert.equal(single.caption, "Maroon saree"); assert.match(single.image_url, /^https:\/\/files\.test\/.+\/out\/.+\.jpg\?token=t$/); let v = await s.view(); assert.equal(v.posts[0].step, "posted"); assert.equal(v.posts[0].link, "https://www.instagram.com/p/made-up/"); assert.equal(s.files.size, 0, "nothing left in storage");
  const three = await up(3, "post"); assert.equal(three.length, 4); assert.ok(three.slice(0, 3).every((b) => b.is_carousel_item === true && !b.caption)); assert.equal(three[3].media_type, "CAROUSEL"); assert.equal(three[3].children.split(",").length, 3);
  const [story] = await up(1, "story"); assert.deepEqual([story.media_type, story.caption], ["STORIES", undefined]); const [reel] = await up(4, "slideshow"); assert.equal(reel.media_type, "REELS"); assert.match(reel.video_url, /\.mp4\?/); assert.equal(reel.caption, "Maroon saree");
  const { upload } = await s.change({ do: "video", type: "video/mp4", size: 5 }); await assert.rejects(s.change({ do: "ready", id: upload!.id }), /did not arrive/); await assert.rejects(s.change({ do: "post", id: upload!.id, kind: "reel", caption: "" }), /not arrived/); s.files.set(upload!.path, Buffer.from("12345")); await s.change({ do: "ready", id: upload!.id }); await assert.rejects(s.change({ do: "post", id: upload!.id, kind: "slideshow", caption: "" }), /cannot be made/);
  await s.change({ do: "post", id: upload!.id, kind: "reel", caption: "" }); await advance(s.w, SHOP, upload!.id); assert.equal((await s.view()).posts[0].step, "posted"); assert.equal(s.made("/media_publish").length, 5); assert.equal(s.files.size, 0);
  await assert.rejects(s.change({ do: "video", type: "video/webm", size: 5 }), /MP4 or MOV/); await assert.rejects(s.change({ do: "video", type: "video/mp4", size: 200_000_000 }), /100 MB/); await assert.rejects(addPhoto(s.w, who, Buffer.from("not a photo")), /cannot be opened/);
  await assert.rejects(changeInstagram(s.w, { businessId: OTHER, userId: OWNER }, { do: "cancel", id: (await s.view()).posts[0].id }), /no longer here/);
});

test("a post never goes up twice, and never by surprise", async () => {
  const s = await shop(); await connect(s.w, who, "good"); const ready = async () => { const p = (await addPhoto(s.w, who, await picture())).id; await s.change({ do: "post", id: p, kind: "post", caption: "x" }); return p; }, step = async (p: string) => (await s.view()).posts.find((x) => x.id === p)!, published = () => s.made("/media_publish").length;
  let p = await ready(); await s.change({ do: "post", id: p, kind: "post", caption: "x" }); await Promise.all([advance(s.w, SHOP, p), advance(s.w, SHOP, p), advance(s.w, SHOP, p)]); await advance(s.w, SHOP, p); await s.change({ do: "post", id: p, kind: "post", caption: "x" }); await advance(s.w, SHOP, p); assert.equal(published(), 1, "pressed twice and worked on by many");
  for (const quiet of ["silent", "down"]) { const before = published(); p = await ready(); s.meta.publish = quiet; await advance(s.w, SHOP, p); await advance(s.w, SHOP, p); assert.equal((await step(p)).step, "unsure"); await s.change({ do: "post", id: p, kind: "post", caption: "x" }); await advance(s.w, SHOP, p); assert.equal(published(), before + 1, "no clear answer: not repeated"); s.meta.publish = "ok"; }
  await assert.rejects(s.change({ do: "check", id: p }), /two minutes/); s.clock.t += 3 * 60_000; s.meta.states = ["PUBLISHED"]; await s.change({ do: "check", id: p }); assert.equal((await step(p)).step, "posted");
  p = await ready(); s.meta.publish = "silent"; await advance(s.w, SHOP, p); s.meta.publish = "ok"; s.clock.t += 3 * 60_000; s.meta.states = ["FINISHED"]; await s.change({ do: "check", id: p }); assert.equal((await step(p)).step, "failed"); await s.change({ do: "post", id: p, kind: "post", caption: "x" }); await advance(s.w, SHOP, p); assert.equal((await step(p)).step, "posted", "Instagram said it was not up, so it may be tried again");
  p = await ready(); s.meta.publish = "early"; await advance(s.w, SHOP, p); assert.equal((await step(p)).step, "posted", "not ready yet, then ready");
  const kept = s.files.size; p = await ready(); s.meta.publish = "full"; await advance(s.w, SHOP, p); assert.match((await step(p)).note, /so many posts a day/); s.meta.publish = "ok"; assert.equal(s.files.size, kept + 1, "the person's photo is kept to try again"); await s.change({ do: "cancel", id: p }); assert.equal(s.files.size, kept);
  p = await ready(); s.meta.states = ["IN_PROGRESS", "ERROR"]; await advance(s.w, SHOP, p); assert.match((await step(p)).note, /MP4 or MOV/); p = await ready(); s.meta.media = "refused"; await advance(s.w, SHOP, p); assert.match((await step(p)).note, /shape/); p = await ready(); s.meta.media = "down"; await advance(s.w, SHOP, p); assert.equal((await step(p)).step, "failed"); s.meta.media = "ok"; assert.ok(!JSON.stringify(await s.view()).includes("SECRET"));
  // Cut off: while preparing it is taken up again; while publishing nobody knows.
  let before = published(); p = await ready(); await s.pg.query("update instagram_posts set step='preparing', claimed_at=$1, tries=1 where id=$2", [new Date(s.clock.t).toISOString(), p]); await advance(s.w, SHOP, p); assert.equal(published(), before); s.clock.t += 7 * 60_000; await advance(s.w, SHOP, p); assert.equal(published(), before + 1);
  before = published(); p = await ready(); await s.pg.query("update instagram_posts set step='publishing', claimed_at=$1, containers='{\"main\":\"18000001\"}' where id=$2", [new Date(s.clock.t).toISOString(), p]); s.clock.t += 7 * 60_000; await advance(s.w, SHOP, p); assert.equal((await step(p)).step, "unsure"); assert.equal(published(), before);
  p = await ready(); s.clock.t += 31 * 60_000; await advance(s.w, SHOP, p); assert.equal((await step(p)).step, "held"); assert.equal(published(), before); await s.change({ do: "post", id: p, kind: "post", caption: "x" }); process.env.THREADFLO_INSTAGRAM = OTHER; await advance(s.w, SHOP, p); process.env.THREADFLO_INSTAGRAM = `${SHOP},${OTHER}`; assert.equal((await step(p)).step, "held", "switched off meanwhile"); assert.equal(published(), before);
  p = await ready(); s.meta.dead = true; await advance(s.w, SHOP, p); assert.equal((await step(p)).step, "failed"); assert.equal((await s.view()).state, "expired"); await assert.rejects(s.change({ do: "history" }), /Connect Instagram again/);
  await s.change({ do: "disconnect" }); assert.equal(s.files.size, 0); assert.equal((await s.view()).state, "not_connected"); for (const t of ["accounts", "buyers", "messages", "posts"]) assert.equal((await s.rows(`select 1 from instagram_${t}`)).length, 0);
});

test("photos fit Instagram's rules and carry nothing private", async () => {
  const clean = await cleanPhoto(await picture(3000, 4000)); assert.ok(Math.max(clean.wide, clean.tall) <= 2160); assert.ok(!clean.bytes.includes("PRIVATE-NOTE")); await assert.rejects(picture(200, 200).then(cleanPhoto), /too small/);
  for (const [wide, tall] of [[500, 2000], [2000, 500], [900, 900]]) { const f = frameFor({ wide, tall }), out = await sharp((await fitPhoto(await picture(wide, tall), f)).bytes).metadata(); assert.equal(out.format, "jpeg"); const shape = out.width! / out.height!; assert.ok(shape >= 0.8 && shape <= 1.91, String(shape)); }
});
const program = [process.env.THREADFLO_TEST_FFMPEG, "node_modules/ffmpeg-static/ffmpeg", "/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((p) => p && existsSync(p));
test("a reel made from photos is a file Instagram takes", { skip: program ? false : "no ffmpeg here" }, async () => {
  const file = await makeReel(program!, [await picture(), await picture(1600, 900, "#1f3a5f")]), at = (box: string) => file.indexOf(Buffer.from(box)); assert.ok(at("moov") > 0 && at("moov") < at("mdat"), "index at the front"); assert.equal(at("elst"), -1, "no edit list"); assert.ok(at("avc1") > 0 && at("mp4a") > 0); assert.ok(reelSeconds(2) >= 3 && reelSeconds(10) <= 60);
});
