import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Pool } from "pg";
import { NextRequest } from "next/server";
import { deleteFile, filesStatus, filesView, finishUpload, forgetFilesStored, openFile, saveFile, startChatUpload, startUpload } from "../lib/living-map/hq-files";
import { answerChat, chatDataNotice, chatLimits, chatToolList, type ChatDeps } from "../lib/living-map/hq-chat-tools";
import { defaultBucket, filesConfig, filesMissing, filesStorage, filesVariables, StorageFailure, type FilesStorage } from "../lib/living-map/hq-files-storage";
import { categoryLabel, cleanName, fileCategories, fileLimits, fileProblem, FilesError, formatBytes, mimeOf, objectPath, plainBytes, readFileFields, readNewFile, sourceLabel,
  safeName, safeTypes, setupProblem, storedName, titleFromName } from "../lib/living-map/hq-files-view";
import { looksSecret } from "../lib/living-map/hq-logistics-view";
import { settingGroups, settingRules, settingsStatus } from "../lib/living-map/hq-logistics-settings";
import { GET, POST } from "../app/api/internal/hq-worker/files/route";

// Offline. No database, no network and no real storage: the key here is made for the test and thrown away, the storage
// is a local fake and so is the database. Every name, bill and shop is made up.
const refused = (code: string) => (error: unknown) => error instanceof FilesError && error.code === code;
const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const project = "abcdefghijklmnopqrst";
const env = () => ({ THREADFLO_HQ_FILES_URL: `https://${project}.supabase.co`, THREADFLO_HQ_FILES_KEY: "sb_secret_" + randomBytes(18).toString("hex") });
const bill = { category: "supplier-bills", title: "Meera Textiles bill, November", note: "Cotton, 40 metres", component: null, name: "meera-textiles-nov.pdf", bytes: 48_211, type: "application/pdf" };

test("the categories are one list, used by the page, the server, Slack and the database", () => {
  assert.deepEqual(fileCategories.map(category => [category.id, category.label]), [
    ["supplier-bills", "Supplier bills"], ["sales-documents", "Sales invoices and orders"], ["job-work", "Job work slips"], ["product-photos", "Product photos"],
    ["stock-reports", "Stock registers and reports"], ["merchant-notes", "Merchant notes and research"], ["company", "Company and legal"],
    ["pitch", "Pitch and investors"], ["screens", "Screenshots and designs"], ["other", "Other"]]);
  const migration = read("supabase/hq/018_files.sql");
  const checked = /category in \(([^)]+)\)/.exec(migration)![1].split(",").map(id => id.trim().replace(/'/g, ""));
  assert.deepEqual(checked, fileCategories.map(category => category.id));
  assert.equal(categoryLabel("company"), "Company and legal");
  assert.equal(fileLimits.bytes, 52_428_800);
  assert.ok(migration.includes("bytes <= " + fileLimits.bytes) && migration.includes("'hq-files', false, " + fileLimits.bytes));
  assert.deepEqual([fileLimits.title, fileLimits.note, fileLimits.name, fileLimits.message, fileLimits.link], [120, 240, 200, 10, 60]);
});

test("what a founder says about a file is read strictly, and anything that looks like a secret is refused", () => {
  const items = new Set(["module:purchase"]);
  assert.deepEqual(readNewFile(bill, items), { category: "supplier-bills", title: "Meera Textiles bill, November", note: "Cotton, 40 metres", component: null,
    name: "meera-textiles-nov.pdf", mime: "application/pdf", bytes: 48_211 });
  assert.equal(readNewFile({ ...bill, component: "module:purchase" }, items).component, "module:purchase");
  // One line each; control characters become spaces; an empty note is no note.
  assert.equal(readFileFields({ ...bill, title: "Meera\u200bTextiles\nbill" }).title, "Meera Textiles bill");
  assert.equal(readFileFields({ ...bill, note: "  " }).note, null);
  for (const [change, code] of [[{ title: "" }, "invalid_command"], [{ title: "x".repeat(121) }, "invalid_command"], [{ note: "x".repeat(241) }, "invalid_command"],
    [{ category: "bills" }, "invalid_command"], [{ category: undefined }, "invalid_command"], [{ component: "module:elsewhere" }, "invalid_command"],
    [{ component: "not an item" }, "invalid_command"], [{ component: 7 }, "invalid_command"], [{ title: 12 }, "invalid_command"],
    [{ title: "Portal login Hunter2024!" }, "private_text"], [{ note: "password: correcthorsebattery" }, "private_text"],
    [{ title: "sk-" + "a".repeat(30) }, "private_text"], [{ note: randomBytes(16).toString("hex") }, "private_text"]] as const) {
    assert.throws(() => readNewFile({ ...bill, ...change }, items), refused(code), JSON.stringify(Object.keys(change)));
  }
  for (const input of [null, "bill", [bill]]) assert.throws(() => readFileFields(input), refused("invalid_command"));
  // The size: a whole number of bytes, more than nothing, 50 MB at most.
  for (const bytes of [0, -1, 1.5, "48211", null, Number.MAX_SAFE_INTEGER + 2]) assert.throws(() => readNewFile({ ...bill, bytes }), refused("invalid_command"), String(bytes));
  assert.throws(() => readNewFile({ ...bill, bytes: fileLimits.bytes + 1 }), refused("too_big"));
  assert.equal(readNewFile({ ...bill, bytes: fileLimits.bytes }).bytes, fileLimits.bytes);
  // The name: its last part only, on one line, bounded.
  assert.equal(readNewFile({ ...bill, name: "C:\\Users\\someone\\Desktop\\bill nov.pdf" }).name, "bill nov.pdf");
  assert.equal(cleanName("../../etc/passwd"), "passwd");
  for (const name of ["", "   ", "..", "folder/", 7, null, "x".repeat(201)]) assert.throws(() => readNewFile({ ...bill, name }), refused("invalid_command"), String(name));
  // A camera's name reads like a password to the screen. The file is not refused; HQ keeps the title as its name instead.
  for (const name of ["IMG_4821.jpg", "IMG-20261225-WA0012.jpg", "Invoice_KS-1182a.pdf", randomBytes(16).toString("hex") + ".pdf"]) {
    assert.equal(looksSecret(name), true, name);
    const kept = readNewFile({ ...bill, name }).name;
    assert.equal(looksSecret(kept), false, kept);
    assert.equal(kept, "Meera Textiles bill, November." + name.split(".").pop());
  }
  assert.equal(storedName("IMG_4821.jpg", "a/b"), "a b.jpg");
  assert.equal(storedName(randomBytes(16).toString("hex"), ""), "file");
  assert.equal(storedName("gst certificate.pdf", "Anything"), "gst certificate.pdf");
  assert.equal(titleFromName("Meera_Textiles_bill.nov.pdf"), "Meera Textiles bill.nov");
  assert.equal(looksSecret(titleFromName("IMG_4821.jpg")), false);
  assert.deepEqual([formatBytes(1), formatBytes(900), formatBytes(48_211), formatBytes(1_258_291), formatBytes(fileLimits.bytes)], ["1 byte", "900 bytes", "47.1 KB", "1.2 MB", "50 MB"]);
  assert.equal(fileProblem("private_text"), "This looks like a password. Put it in the vault and link it here.");
  assert.equal(fileProblem("something_new"), "HQ couldn’t do this. Try again.");
});

test("HQ decides where a file goes, and records only a type that cannot run in a browser", () => {
  const id = randomUUID(), at = new Date("2026-12-25T10:00:00Z");
  assert.equal(objectPath("supplier-bills", id, "meera-textiles-nov.pdf", at), `supplier-bills/2026/${id}-meera-textiles-nov.pdf`);
  const shape = new RegExp(/path ~ '([^']+)'/.exec(read("supabase/hq/018_files.sql"))![1]);
  for (const name of ["Bill (Nov) #12.PDF", "../../../etc/passwd", "..", "साड़ी सूची.xlsx", "a".repeat(200) + ".jpeg", ".env", "bill.pdf/../../x", "con\u0000trol.txt", "x.tar.gz", "résumé final.docx"]) {
    const path = objectPath("other", id, name, at);
    assert.match(path, shape, name);
    assert.ok(path.startsWith(`other/2026/${id}-`) && !path.includes("..") && path.length < 200, path);
  }
  assert.equal(safeName("Bill (Nov) #12.PDF"), "Bill-Nov-12.pdf");
  assert.equal(safeName("साड़ी सूची.xlsx"), "file.xlsx");
  assert.equal(safeName("../../../etc/passwd"), "etc-passwd");
  assert.throws(() => objectPath("bills" as "other", id, "x.pdf"), refused("invalid_command"));
  assert.throws(() => objectPath("other", "../" + id, "x.pdf"), refused("invalid_command"));

  // By the name's extension; a name without one may use the claimed type, if it is a safe one.
  assert.equal(mimeOf("bill.PDF", "text/html"), "application/pdf");
  assert.equal(mimeOf("photo.jpeg"), "image/jpeg");
  assert.equal(mimeOf("stock.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(mimeOf("scan", "image/png; charset=binary"), "image/png");
  for (const [name, claimed] of [["page.html", "text/html"], ["page.htm", "image/png"], ["drawing.svg", "image/svg+xml"], ["script.js", "text/javascript"],
    ["feed.xml", "application/xml"], ["page.xhtml", "application/xhtml+xml"], ["scan", "text/html"], ["scan", "image/svg+xml"], ["scan", undefined], ["thing.unknown", "application/pdf"]] as const) {
    assert.equal(mimeOf(name, claimed), plainBytes, name);
  }
  for (const type of safeTypes) assert.doesNotMatch(type, /html|svg|xml$|javascript|ecmascript/);
});

// ------------------------------------------------------------------ The storage client

type Call = { url: string; init: RequestInit & { headers: Record<string, string> } };
function fakeFetch(answer: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const send = (async (url: RequestInfo | URL, init?: RequestInit) => { const call = { url: String(url), init: init as Call["init"] }; calls.push(call); return answer(call); }) as typeof fetch;
  return { calls, send };
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

test("file storage is used only with a Supabase project address and a server key, and never says a value", () => {
  const good = env();
  assert.deepEqual(filesConfig(good), { url: good.THREADFLO_HQ_FILES_URL, key: good.THREADFLO_HQ_FILES_KEY, bucket: defaultBucket });
  assert.equal(filesConfig({ ...good, THREADFLO_HQ_FILES_BUCKET: "founders-files" })!.bucket, "founders-files");
  assert.deepEqual(filesMissing({}), ["THREADFLO_HQ_FILES_URL", "THREADFLO_HQ_FILES_KEY"]);
  assert.deepEqual(filesMissing(good), []);
  for (const url of [`http://${project}.supabase.co`, `https://${project}.supabase.co/`, `https://${project}.supabase.co/storage/v1`, `https://${project}.supabase.co:8443`,
    `https://user:pass@${project}.supabase.co`, `https://${project}.supabase.co.example.test`, "https://example.test", `https://${project}.supabase.in`, "https://short.supabase.co",
    `https://${project.toUpperCase()}.supabase.co`, `https://${project}.supabase.co?x=1`, `https://x.${project}.supabase.co`]) {
    assert.equal(filesConfig({ ...good, THREADFLO_HQ_FILES_URL: url }), null, url);
    assert.deepEqual(filesMissing({ ...good, THREADFLO_HQ_FILES_URL: url }), ["THREADFLO_HQ_FILES_URL"]);
  }
  // Never a merchant project: HQ's files do not live beside merchants' data.
  for (const ref of [/PRODUCTION_SUPABASE_REF = "([a-z0-9]{20})"/, /STAGING_SUPABASE_REF = "([a-z0-9]{20})"/].map(pattern => pattern.exec(read("lib/server/environment.ts"))?.[1])) {
    assert.ok(ref, "the merchant projects are named in lib/server/environment.ts");
    assert.equal(filesConfig({ ...good, THREADFLO_HQ_FILES_URL: `https://${ref}.supabase.co` }), null);
  }
  for (const key of ["", "anything", "sb_publishable_" + "a".repeat(24), "sb_secret_", "eyJabc.def", "sb_secret_" + "a".repeat(20) + " x"]) assert.equal(filesConfig({ ...good, THREADFLO_HQ_FILES_KEY: key }), null, key);
  assert.ok(filesConfig({ ...good, THREADFLO_HQ_FILES_KEY: ["eyJ" + "a".repeat(20), "b".repeat(30), "c".repeat(30)].join(".") }));
  assert.deepEqual(filesMissing({ ...good, THREADFLO_HQ_FILES_BUCKET: "Not A Bucket" }), ["THREADFLO_HQ_FILES_BUCKET"]);
  assert.deepEqual([...filesVariables], ["THREADFLO_HQ_FILES_URL", "THREADFLO_HQ_FILES_KEY", "THREADFLO_HQ_FILES_BUCKET"]);
  assert.ok(!JSON.stringify([filesMissing({ ...good, THREADFLO_HQ_FILES_URL: "x" }), setupProblem({ stored: false, missing: filesMissing({}) })]).includes(good.THREADFLO_HQ_FILES_KEY));
  assert.throws(() => filesStorage({ url: "https://example.test", key: good.THREADFLO_HQ_FILES_KEY, bucket: defaultBucket }), StorageFailure);
});

test("every call to the storage goes to the configured project only, with the key, without redirects and with a time limit", async () => {
  const config = filesConfig(env())!, base = config.url + "/storage/v1", id = randomUUID(), path = `supplier-bills/2026/${id}-bill.pdf`;
  const { calls, send } = fakeFetch(({ url, init }) => {
    if (init.method === "POST" && url.includes("/object/upload/sign/")) return json({ url: `/object/upload/sign/${defaultBucket}/${path}?token=upload-token` });
    if (init.method === "POST" && url.includes("/object/sign/")) return json({ signedURL: `/object/sign/${defaultBucket}/${path}?token=read-token` });
    if (init.method === "GET") return json({ id: randomUUID(), name: path, size: 48_211, content_type: "application/pdf", metadata: {} });
    return json(init.method === "DELETE" ? [] : { Key: defaultBucket + "/" + path });
  });
  const storage = filesStorage(config, { send });
  assert.equal(await storage.signUpload(path), `${base}/object/upload/sign/${defaultBucket}/${path}?token=upload-token`);
  assert.deepEqual(await storage.info(path), { bytes: 48_211 });
  // Always a download: the storage answers "attachment" for a link with `download`, so nothing is shown inside a page.
  const link = new URL(await storage.signDownload(path, "Meera bill (Nov).pdf"));
  assert.deepEqual([link.origin + link.pathname, link.searchParams.get("token"), link.searchParams.get("download")],
    [`${base}/object/sign/${defaultBucket}/${path}`, "read-token", "Meera bill (Nov).pdf"]);
  await storage.upload(path, Buffer.from("%PDF-1.7 made up"), "application/pdf");
  await storage.remove(path);
  assert.deepEqual(calls.map(call => [call.init.method, call.url.slice(base.length)]), [
    ["POST", `/object/upload/sign/${defaultBucket}/${path}`], ["GET", `/object/info/${defaultBucket}/${path}`], ["POST", `/object/sign/${defaultBucket}/${path}`],
    ["POST", `/object/${defaultBucket}/${path}`], ["DELETE", `/object/${defaultBucket}`]]);
  for (const { url, init } of calls) {
    assert.equal(new URL(url).origin, config.url);
    assert.deepEqual([init.headers.apikey, init.headers.authorization, init.redirect, init.cache], [config.key, "Bearer " + config.key, "error", "no-store"]);
    assert.ok(init.signal instanceof AbortSignal);
  }
  assert.deepEqual(JSON.parse(String(calls[2].init.body)), { expiresIn: 60 });
  assert.deepEqual([calls[3].init.headers["content-type"], calls[3].init.headers["x-upsert"]], ["application/pdf", "false"]);
  assert.deepEqual(JSON.parse(String(calls[4].init.body)), { prefixes: [path] });

  // A place HQ did not make is never asked for; the key goes nowhere.
  const quiet = fakeFetch(() => json({}));
  const strict = filesStorage(config, { send: quiet.send });
  for (const bad of ["../other-bucket/x", "supplier-bills/2026/x.pdf", `supplier-bills/2026/${id}-a/b.pdf`, `https://example.test/${id}`, "", `supplier-bills/2026/${id}-bill.pdf?x=1`]) {
    for (const run of [() => strict.signUpload(bad), () => strict.info(bad), () => strict.signDownload(bad, "x"), () => strict.upload(bad, Buffer.from("x"), "application/pdf"), () => strict.remove(bad)]) {
      await assert.rejects(run(), StorageFailure, bad);
    }
  }
  await assert.rejects(strict.upload(path, Buffer.alloc(0), "application/pdf"), StorageFailure);
  await assert.rejects(strict.upload(path, Buffer.from("x"), "text/html; charset=utf-8"), StorageFailure);
  assert.equal(quiet.calls.length, 0);

  // An answer that points anywhere else, or at another object, is refused: a founder's browser is never sent there.
  for (const answer of [{ url: "https://example.test/object/upload/sign/x?token=t" }, { url: `//example.test/object/upload/sign/${defaultBucket}/${path}?token=t` },
    { url: `/object/upload/sign/${defaultBucket}/other?token=t` }, { url: `/object/upload/sign/${defaultBucket}/${path}` }, { url: `/object/upload/sign/${defaultBucket}/${path}?token=t&download=x` }, { url: 7 }, {}, null]) {
    await assert.rejects(filesStorage(config, { send: fakeFetch(() => json(answer)).send }).signUpload(path), StorageFailure, JSON.stringify(answer));
  }
  // Not there: 400 or 404. Anything else, a failure, never an invented size.
  for (const status of [400, 404]) assert.equal(await filesStorage(config, { send: fakeFetch(() => json({ error: "not_found" }, status)).send }).info(path), null);
  for (const status of [401, 403, 500]) await assert.rejects(filesStorage(config, { send: fakeFetch(() => json({}, status)).send }).info(path), StorageFailure);
  await assert.rejects(filesStorage(config, { send: fakeFetch(() => json({ size: "many" })).send }).info(path), StorageFailure);
  for (const status of [400, 403, 500]) for (const run of [(storage: FilesStorage) => storage.remove(path), (storage: FilesStorage) => storage.upload(path, Buffer.from("x"), "application/pdf"),
    (storage: FilesStorage) => storage.signDownload(path, "x"), (storage: FilesStorage) => storage.signUpload(path)]) {
    await assert.rejects(run(filesStorage(config, { send: fakeFetch(() => json({ message: "no" }, status)).send })), StorageFailure);
  }
  // A network failure says nothing of the key or the address.
  const failure = await filesStorage(config, { send: (async () => { throw new Error("connect " + config.url + " " + config.key); }) as unknown as typeof fetch }).info(path).catch(error => error);
  assert.ok(failure instanceof StorageFailure);
  assert.ok(!String(failure.message + failure.stack).includes(config.key) && !String(failure.message).includes(project));
});

// ------------------------------------------------------------------ The server logic, on a fake database and bucket

type Stored = Record<string, unknown> & { id: string; path: string; bytes: number; state: string; updated_at: string; deleted_at: string | null };
function fakes({ table = true, chats = true }: { table?: boolean; chats?: boolean } = {}) {
  const rows: Stored[] = [], objects = new Map<string, number>(), log: string[] = [], asked: string[] = [];
  // Calls counted against a founder's ten minutes, as the connector counts them.
  const used: Record<string, number> = { add: 0, read: 0, run: 0 };
  let tick = Date.UTC(2026, 11, 25, 10, 0, 0);
  const now = () => new Date(tick += 1000).toISOString().replace("Z", "000Z");
  const live = (id: unknown) => rows.find(row => row.id === id && !row.deleted_at);
  const db = { async query(sql: string, params: unknown[] = []) {
    const text = sql.replace(/\s+/g, " ").trim();
    asked.push(text);
    if (text.startsWith("INSERT INTO threadflo_hq.chat_limits")) return { rows: [{ used: ++used[params[1] as string] }], rowCount: 1 };
    if (text.includes("to_regclass")) return { rows: [{ found: table }], rowCount: 1 };
    if (text.includes("information_schema.columns")) return { rows: [{ found: table && chats }], rowCount: 1 };
    if (!table) throw Object.assign(new Error("no table"), { code: "42P01" });
    // Before migration 019 the column is not there: naming it fails, as it would in Postgres.
    if (!chats && text.includes("chat_key")) throw Object.assign(new Error("no column"), { code: "42703" });
    if (text.includes("WHERE created_by=$1 AND chat_key=$2")) { const row = rows.find(item => item.created_by === params[0] && item.chat_key === params[1]);
      return { rows: row ? [{ ...row, bytes: String(row.bytes), deleted: Boolean(row.deleted_at) }] : [], rowCount: row ? 1 : 0 }; }
    if (text.startsWith("SELECT category, title FROM")) { const row = live(params[0]); return row?.state === "stored" ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 }; }
    if (text.startsWith("INSERT INTO threadflo_hq.files")) {
      const [id, category, title, note, component, name, mime, bytes, path, founder, key = null] = params as string[];
      if (rows.some(row => row.path === path)) throw Object.assign(new Error("duplicate"), { code: "23505" });
      if (key !== null && rows.some(row => row.created_by === founder && row.chat_key === key)) return { rows: [], rowCount: 0 };
      const at = now();
      rows.push({ id, category, title, note, component, name, mime, bytes: Number(bytes), path, source: key === null ? "hq" : "chat", chat_key: key, slack_permalink: null, state: "pending", created_by: founder, created_at: at,
        updated_by: founder, updated_at: at, deleted_at: null, deleted_by: null });
      log.push("insert");
      return { rows: [], rowCount: 1 };
    }
    if (text.startsWith("SELECT id, category")) { const found = rows.filter(row => !row.deleted_at && row.state === "stored").sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return { rows: found.map(row => ({ ...row, bytes: String(row.bytes) })), rowCount: found.length }; }
    if (text.startsWith("SELECT path, bytes::text AS bytes, state")) { const row = rows.find(item => item.id === params[0] && item.created_by === params[1] && !item.deleted_at);
      return { rows: row ? [{ path: row.path, bytes: String(row.bytes), state: row.state }] : [], rowCount: row ? 1 : 0 }; }
    if (text.startsWith("SELECT path, name")) { const row = live(params[0]); return row?.state === "stored" ? { rows: [row], rowCount: 1 } : { rows: [], rowCount: 0 }; }
    if (text.startsWith("SELECT 1 FROM threadflo_hq.files WHERE id=$1")) return { rows: [], rowCount: live(params[0])?.state === "stored" ? 1 : 0 };
    if (text.startsWith("SELECT path FROM")) { const row = live(params[0]); const hit = row?.state === "stored" && Date.parse(row.updated_at) === Date.parse(String(params[1]));
      return { rows: hit ? [{ path: row!.path }] : [], rowCount: hit ? 1 : 0 }; }
    if (text.includes("SET state='stored'")) { const row = live(params[0]); if (row?.state === "pending") Object.assign(row, { state: "stored", updated_by: params[1], updated_at: now() }); return { rows: [], rowCount: row ? 1 : 0 }; }
    if (text.includes("SET category=$3")) {
      const row = live(params[0]);
      if (row?.state !== "stored" || Date.parse(row.updated_at) !== Date.parse(String(params[6]))) return { rows: [], rowCount: 0 };
      Object.assign(row, { category: params[2], title: params[3], note: params[4], component: params[5], updated_by: params[1], updated_at: now() });
      return { rows: [], rowCount: 1 };
    }
    if (text.includes("SET deleted_at=clock_timestamp()")) {
      const row = live(params[0]);
      if (!row || (text.includes("state='pending'") && row.state !== "pending")) return { rows: [], rowCount: 0 };
      Object.assign(row, { deleted_at: now(), deleted_by: params[1], updated_by: params[1], updated_at: now() });
      log.push("hide");
      return { rows: [], rowCount: 1 };
    }
    throw new Error("the fake database does not know: " + text.slice(0, 80));
  } } as unknown as Pool;
  const failing = { remove: false };
  const storage: FilesStorage = {
    async signUpload(path) { log.push("sign " + path); return `https://${project}.supabase.co/storage/v1/object/upload/sign/${defaultBucket}/${path}?token=made-up`; },
    async info(path) { return objects.has(path) ? { bytes: objects.get(path)! } : null; },
    async signDownload(path, name) { return `https://${project}.supabase.co/storage/v1/object/sign/${defaultBucket}/${path}?token=made-up&download=${encodeURIComponent(name)}`; },
    async upload(path, bytes) { objects.set(path, bytes.length); },
    async remove(path) { if (failing.remove) throw new StorageFailure("answer"); log.push("remove"); objects.delete(path); },
  };
  return { db, rows, objects, log, storage, failing, asked, used };
}

test("a file is listed only after HQ has seen it arrive at the size it was told; a path from the browser is ignored", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const { db, rows, objects, storage } = fakes(), mady = randomUUID(), advik = randomUUID(), at = new Date("2026-12-25T10:00:00Z");
  const started = await startUpload(db, storage, mady, { action: "start", path: "company/2020/mine", fields: { ...bill, path: "../../somewhere/else.exe", id: randomUUID(), state: "stored", source: "slack" } }, null, at);
  const [row] = rows;
  assert.equal(row.path, `supplier-bills/2026/${started.id}-meera-textiles-nov.pdf`);
  assert.deepEqual([row.state, row.source, row.created_by, row.mime], ["pending", "hq", mady, "application/pdf"]);
  assert.deepEqual(started.upload, { url: `https://${project}.supabase.co/storage/v1/object/upload/sign/${defaultBucket}/${row.path}?token=made-up`, method: "PUT",
    headers: { "content-type": "application/pdf", "x-upsert": "false" } });
  // Not listed, not openable, and nobody else can finish it.
  assert.deepEqual((await filesView(db, [])).files, []);
  await assert.rejects(openFile(db, storage, { id: started.id }), refused("unknown_file"));
  await assert.rejects(finishUpload(db, storage, advik, { id: started.id }), refused("unknown_file"));
  await assert.rejects(finishUpload(db, storage, mady, { id: started.id }), refused("upload_missing"));
  // Something else arrived: HQ removes it and keeps nothing.
  objects.set(row.path, 999);
  await assert.rejects(finishUpload(db, storage, mady, { id: started.id }), refused("size_mismatch"));
  assert.equal(objects.size, 0);
  assert.deepEqual((await filesView(db, [])).files, []);
  await assert.rejects(finishUpload(db, storage, mady, { id: started.id }), refused("unknown_file"));

  const again = await startUpload(db, storage, mady, { fields: { ...bill, name: "page.html", type: "text/html" } }, null, at);
  const kept = rows.find(item => item.id === again.id)!;
  assert.deepEqual([kept.mime, again.upload.headers["content-type"]], [plainBytes, plainBytes]);
  objects.set(kept.path, bill.bytes);
  assert.deepEqual(await finishUpload(db, storage, mady, { id: again.id }), { ok: true, id: again.id });
  assert.deepEqual(await finishUpload(db, storage, mady, { id: again.id }), { ok: true, id: again.id });
  const view = await filesView(db, []);
  assert.deepEqual([view.state, view.problem, view.files.length], ["ready", null, 1]);
  assert.deepEqual({ ...view.files[0], createdAt: "", updatedAt: "" }, { id: again.id, category: "supplier-bills", title: bill.title, note: bill.note, component: null, name: "page.html",
    mime: plainBytes, bytes: bill.bytes, source: "hq", slackPermalink: null, createdBy: mady, createdAt: "", updatedBy: mady, updatedAt: "" });
  // Either founder opens it: a link for 60 seconds that downloads it under its own name.
  const opened = await openFile(db, storage, { id: again.id });
  assert.equal(opened.seconds, 60);
  assert.equal(new URL(opened.url).searchParams.get("download"), "page.html");
  // Refused before anything is asked of the database or the bucket.
  const before = rows.length;
  for (const [fields, code] of [[{ ...bill, title: "Hunter2024!" }, "private_text"], [{ ...bill, bytes: fileLimits.bytes + 1 }, "too_big"], [{ ...bill, category: "x" }, "invalid_command"], [undefined, "invalid_command"]] as const) {
    await assert.rejects(startUpload(db, storage, mady, { fields }), refused(code));
  }
  for (const id of ["", "x", 7, null]) for (const run of [() => finishUpload(db, storage, mady, { id }), () => openFile(db, storage, { id })]) await assert.rejects(run(), refused("invalid_command"));
  assert.equal(rows.length, before);
});

test("both founders edit a file; an edit or delete made on an older copy loses; deleting removes the bytes, then hides the row", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const { db, rows, objects, log, storage, failing } = fakes(), mady = randomUUID(), advik = randomUUID(), items = new Set(["module:purchase"]);
  const { id } = await startUpload(db, storage, mady, { fields: bill });
  objects.set(rows[0].path, bill.bytes);
  await finishUpload(db, storage, mady, { id });
  const shown = (await filesView(db, [])).files[0];
  const fields = { category: "company", title: "GST certificate", note: null, component: "module:purchase" };
  assert.deepEqual(await saveFile(db, advik, { id, since: shown.updatedAt, fields }, items), { ok: true, id });
  await assert.rejects(saveFile(db, mady, { id, since: shown.updatedAt, fields: { ...fields, title: "Mine" } }, items), refused("file_changed"));
  const edited = (await filesView(db, [])).files[0];
  assert.deepEqual([edited.category, edited.title, edited.note, edited.component, edited.updatedBy, edited.createdBy], ["company", "GST certificate", null, "module:purchase", advik, mady]);
  // The bytes stay where they are when the category changes.
  assert.equal(rows[0].path, `supplier-bills/${new Date().getUTCFullYear()}/${id}-meera-textiles-nov.pdf`);
  await assert.rejects(saveFile(db, mady, { id, since: edited.updatedAt, fields: { ...fields, note: "PIN: 4821" } }, items), refused("private_text"));
  await assert.rejects(saveFile(db, mady, { id, since: edited.updatedAt, fields: { ...fields, component: "module:nowhere" } }, items), refused("invalid_command"));
  await assert.rejects(saveFile(db, mady, { id, since: "yesterday", fields }, items), refused("invalid_command"));
  await assert.rejects(saveFile(db, mady, { id: randomUUID(), since: edited.updatedAt, fields }, items), refused("unknown_file"));
  assert.equal((await filesView(db, [])).files[0].updatedAt, edited.updatedAt);

  await assert.rejects(deleteFile(db, storage, mady, { id, since: shown.updatedAt }), refused("file_changed"));
  // The bucket cannot be reached: nothing is hidden, so HQ never hides a file it still holds.
  failing.remove = true;
  const errors = console.error; console.error = () => undefined; t.after(() => { console.error = errors; });
  await assert.rejects(deleteFile(db, storage, mady, { id, since: edited.updatedAt }), refused("storage_failed"));
  assert.equal((await filesView(db, [])).files.length, 1);
  assert.equal(objects.size, 1);
  failing.remove = false;
  log.length = 0;
  assert.deepEqual(await deleteFile(db, storage, mady, { id, since: edited.updatedAt }), { ok: true });
  assert.deepEqual(log, ["remove", "hide"]);
  assert.equal(objects.size, 0);
  assert.deepEqual((await filesView(db, [])).files, []);
  assert.deepEqual([rows[0].deleted_by, Boolean(rows[0].deleted_at), rows[0].title], [mady, true, "GST certificate"]);
  for (const run of [() => deleteFile(db, storage, mady, { id, since: edited.updatedAt }), () => openFile(db, storage, { id }), () => saveFile(db, mady, { id, since: edited.updatedAt, fields }, items)]) {
    await assert.rejects(run(), refused("unknown_file"));
  }
  assert.deepEqual([filesStatus("invalid_command"), filesStatus("private_text"), filesStatus("too_big"), filesStatus("unknown_file"), filesStatus("file_changed"), filesStatus("upload_missing"),
    filesStatus("size_mismatch"), filesStatus("files_unstored"), filesStatus("files_unset"), filesStatus("storage_failed")], [400, 400, 413, 404, 409, 409, 409, 503, 503, 503]);
});

test("before migration 018, or without the two settings, HQ says exactly what is missing and keeps nothing", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const names = ["THREADFLO_HQ_FILES_URL", "THREADFLO_HQ_FILES_KEY"], mady = randomUUID();
  assert.equal(setupProblem({ stored: true, missing: [] }), null);
  assert.equal(setupProblem({ stored: false, missing: [] }), "File storage isn’t set up on this HQ yet: its database is missing the files table (migration 018).");
  assert.equal(setupProblem({ stored: true, missing: ["THREADFLO_HQ_FILES_KEY"] }), "File storage isn’t set up on this HQ yet: the setting THREADFLO_HQ_FILES_KEY is missing or not in the right shape.");
  assert.equal(setupProblem({ stored: false, missing: names }),
    "File storage isn’t set up on this HQ yet: its database is missing the files table (migration 018), and the settings THREADFLO_HQ_FILES_URL and THREADFLO_HQ_FILES_KEY are missing or not in the right shape.");

  // No table: one question (does it exist?), no failing query, nothing written.
  const bare = fakes({ table: false });
  const asked: string[] = [];
  const watched = { query: (sql: string, params?: unknown[]) => { asked.push(sql); return (bare.db as unknown as { query: (sql: string, params?: unknown[]) => Promise<unknown> }).query(sql, params); } } as unknown as Pool;
  assert.deepEqual(await filesView(watched, names), { state: "unstored", missing: names, problem: setupProblem({ stored: false, missing: names }), files: [] });
  for (const run of [() => startUpload(watched, bare.storage, mady, { fields: bill }), () => finishUpload(watched, bare.storage, mady, { id: randomUUID() }),
    () => openFile(watched, bare.storage, { id: randomUUID() }), () => saveFile(watched, mady, { id: randomUUID(), since: new Date().toISOString(), fields: bill }),
    () => deleteFile(watched, bare.storage, mady, { id: randomUUID(), since: new Date().toISOString() })]) await assert.rejects(run(), refused("files_unstored"));
  assert.ok(asked.length > 0 && asked.every(sql => sql.includes("to_regclass")));
  assert.deepEqual(bare.log, []);
  assert.deepEqual(await filesView(null, []), { state: "unavailable", missing: [], problem: "HQ can’t reach its database right now.", files: [] });

  // The table is there, the settings are not: what is stored is still listed, and nothing can be added, opened or deleted.
  forgetFilesStored();
  const set = fakes();
  const { id } = await startUpload(set.db, set.storage, mady, { fields: bill });
  set.objects.set(set.rows[0].path, bill.bytes);
  await finishUpload(set.db, set.storage, mady, { id });
  const view = await filesView(set.db, names);
  assert.deepEqual([view.state, view.files.length, view.problem], ["unset", 1, setupProblem({ stored: true, missing: names })]);
  for (const run of [() => startUpload(set.db, null, mady, { fields: bill }), () => openFile(set.db, null, { id }), () => deleteFile(set.db, null, mady, { id, since: view.files[0].updatedAt })]) {
    await assert.rejects(run(), refused("files_unset"));
  }
  assert.equal(set.rows.length, 1);
});

test("the files API answers founders only: anyone else gets not found, and nothing is read or written", async () => {
  const req = (method: string, body?: unknown) => new NextRequest("https://hq.example.test/api/internal/hq-worker/files",
    { method, headers: { "content-type": "application/json", origin: "https://hq.example.test" }, body: body ? JSON.stringify(body) : undefined });
  const get = await GET(req("GET"));
  assert.equal(get.status, 404);
  assert.deepEqual(await get.json(), { error: "not_found" });
  for (const action of ["start", "finish", "open", "save", "delete"]) {
    const post = await POST(req("POST", { action, id: randomUUID(), fields: bill }));
    assert.equal(post.status, 404, action);
    assert.deepEqual(await post.json(), { error: "not_found" });
    assert.equal(post.headers.get("cache-control"), "private, no-store");
  }
  // Allowed through the middleware exactly like the Logistics API, and no file passes through the route.
  assert.match(read("middleware.ts"), /"\/api\/internal\/hq-worker\/logistics", "\/api\/internal\/hq-worker\/files"/);
  const route = read("app/api/internal/hq-worker/files/route.ts");
  assert.match(route, /requireEngineeringFounder\(\)/);
  assert.match(route, /sameOriginEngineeringCommand\(req, allowed\.founder\.origin\)/);
  assert.match(route, /readEngineeringCommand\(req, 16_384\)/);
  assert.doesNotMatch(route, /formData|arrayBuffer|\.blob\(/);
  assert.ok((JSON.parse(read("lib/living-map/atlas-routes.json")) as string[]).includes("app/api/internal/hq-worker/files/route.ts"));
});

test("Keys & settings lists the file storage settings by name and status, never a value", () => {
  assert.ok((settingGroups as readonly string[]).includes("Files"));
  assert.deepEqual(settingRules.filter(rule => rule.group === "Files").map(rule => [rule.name, rule.need]),
    [["THREADFLO_HQ_FILES_URL", "feature"], ["THREADFLO_HQ_FILES_KEY", "feature"], ["THREADFLO_HQ_FILES_BUCKET", "optional"]]);
  const status = (values: Record<string, string>) => Object.fromEntries(settingsStatus(values).filter(setting => setting.group === "Files").map(setting => [setting.name, setting.malformed ? "malformed" : setting.status]));
  const good = env();
  assert.deepEqual(status({}), { THREADFLO_HQ_FILES_URL: "optional", THREADFLO_HQ_FILES_KEY: "optional", THREADFLO_HQ_FILES_BUCKET: "optional" });
  assert.deepEqual(status(good), { THREADFLO_HQ_FILES_URL: "set", THREADFLO_HQ_FILES_KEY: "set", THREADFLO_HQ_FILES_BUCKET: "optional" });
  // Half set up: the other one is missing. A wrong shape is said, the value is not.
  assert.deepEqual(status({ THREADFLO_HQ_FILES_URL: good.THREADFLO_HQ_FILES_URL }), { THREADFLO_HQ_FILES_URL: "set", THREADFLO_HQ_FILES_KEY: "missing", THREADFLO_HQ_FILES_BUCKET: "optional" });
  assert.deepEqual(status({ ...good, THREADFLO_HQ_FILES_URL: "https://example.test", THREADFLO_HQ_FILES_BUCKET: "Bad Bucket" }),
    { THREADFLO_HQ_FILES_URL: "malformed", THREADFLO_HQ_FILES_KEY: "set", THREADFLO_HQ_FILES_BUCKET: "malformed" });
  const sent = JSON.stringify(settingsStatus(good));
  assert.ok(!sent.includes(good.THREADFLO_HQ_FILES_KEY) && !sent.includes(good.THREADFLO_HQ_FILES_KEY.slice(0, 16)) && !sent.includes(project));
});

test("018 only adds, the bucket is private, the key stays on the server, and the guide says how to set it up", () => {
  const migration = read("supabase/hq/018_files.sql");
  assert.ok(!/\b(drop table|truncate|delete from|alter table threadflo_hq\.(?!files\b))/i.test(migration));
  assert.equal([...migration.matchAll(/create table (?!if not exists)/gi)].length, 0);
  assert.match(migration, /to_regclass\('storage\.buckets'\) is not null/);
  assert.match(migration, /values \('hq-files', 'hq-files', false, 52428800\)\s+on conflict \(id\) do nothing/);
  assert.match(migration, /revoke all on threadflo_hq\.files from public, anon, authenticated, service_role/);
  assert.match(migration, /grant select, insert, update \(category, title, note, component, state, updated_by, updated_at, deleted_by, deleted_at\)\s+on threadflo_hq\.files to threadflo_hq_writer/);
  // 007 still says what it said: migrations are never edited.
  assert.match(read("supabase/hq/007_logistics.sql"), /Documents are links only, never files\./);
  // The key is used in one place: its shape is checked and it becomes the two headers of a call. Never logged, never in an answer.
  const storage = read("lib/living-map/hq-files-storage.ts");
  assert.equal([...storage.matchAll(/config\.key/g)].length, 3);
  assert.match(storage, /const headers = \{ apikey: config\.key, authorization: "Bearer " \+ config\.key \};/);
  assert.doesNotMatch(storage, /console\./);
  for (const file of ["lib/living-map/hq-files.ts", "lib/living-map/hq-files-slack.ts", "app/api/internal/hq-worker/files/route.ts", "lib/living-map/hq-files-view.ts",
    "app/internal/control-room/map/logistics-files.tsx"]) {
    const text = read(file);
    assert.doesNotMatch(text, /THREADFLO_HQ_FILES_KEY|config\.key/, file);
    for (const line of text.split("\n").filter(row => /console\./.test(row))) assert.match(line, /console\.error\("\[hq-files\] [a-z]+", /, file);
  }
  const guide = read("docs/architecture/hq-files.md");
  for (const word of [...filesVariables, "018_files.sql", "hq-files", "Preview", "files:read", "25 December 2026", "60 seconds", "50 MB", ...fileCategories.map(category => category.label)]) {
    assert.ok(guide.includes(word), word);
  }
  assert.match(read("docs/architecture/hq-logistics.md"), /hq-files\.md/);
  assert.match(read("docs/architecture/hq-slack.md"), /hq-files\.md/);
});

// ------------------------------------------------------------------ From a chat (hq-chat-tools.ts, migration 019)

const chatOrigin = "https://hq.example.test";
type Said = { isError?: boolean; content: { text: string }[] };
/** A founder's connected chat on the fakes: the same `answerChat` the connector's address calls. */
function chat(kit: ReturnType<typeof fakes>, founder: string, over: Partial<ChatDeps["files"]> = {}, runs = false) {
  const people: Record<string, string> = {};
  const deps = { db: kit.db, caller: { founder, label: "mady", connection: randomUUID(), client: "claude", runs }, origin: chatOrigin,
    registry: { components: [{ id: "module:purchase", name: "Purchase", summary: "Buying cloth" }] }, people: ["mady", "advik"], today: "2026-12-25",
    files: { storage: kit.storage, missing: [], who: (id: string) => people[id] ?? null, ...over } } as unknown as ChatDeps;
  const raw = async (name: string, args: unknown = {}) => (await answerChat({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, () => deps, runs)).body!.result as Said;
  const use = async (name: string, args: unknown = {}) => {
    const result = await raw(name, args), text = result.content[0].text;
    assert.equal(result.isError, undefined, text);
    return { text, value: JSON.parse(text.slice(text.indexOf("{"))) as Record<string, any> };
  };
  const refusedBy = async (name: string, args: unknown = {}) => { const result = await raw(name, args); assert.equal(result.isError, true, result.content[0].text); return result.content[0].text; };
  return { use, refusedBy, people };
}
const key = () => randomUUID();
const slip = { category: "job-work", title: "Karigar slip, lot 14", note: "Zari work, 12 pieces", name: "slip-lot-14.pdf", bytes: 20_480 };

test("a chat lists files and stores them: three tools for every connection, closed schemas, and none of them queues, approves or runs", async () => {
  for (const runs of [false, true]) {
    const tools = Object.fromEntries(chatToolList(runs).map(tool => [tool.name, tool]));
    assert.deepEqual([tools.hq_files.annotations.readOnlyHint, tools.hq_store_file.annotations.readOnlyHint, tools.hq_file_stored.annotations.readOnlyHint], [true, false, false]);
    for (const name of ["hq_files", "hq_store_file", "hq_file_stored"]) assert.deepEqual([tools[name].annotations.destructiveHint, (tools[name].inputSchema as { additionalProperties: boolean }).additionalProperties], [false, false], name);
  }
  const { hq_files: list, hq_store_file: store, hq_file_stored: done } = Object.fromEntries(chatToolList().map(tool => [tool.name, tool.inputSchema as { properties: Record<string, Record<string, unknown>>; required: string[] }]));
  const ids = fileCategories.map(category => category.id);
  assert.deepEqual([list.required, Object.keys(list.properties), list.properties.category.enum], [[], ["category", "query"], ids]);
  assert.deepEqual([store.required, Object.keys(store.properties)], [["key", "category", "title", "name", "bytes"], ["key", "category", "title", "note", "item", "name", "bytes", "mime"]]);
  assert.deepEqual([store.properties.category.enum, store.properties.bytes, store.properties.title.maxLength, store.properties.note.maxLength, store.properties.name.maxLength],
    [ids, { type: "integer", minimum: 1, maximum: fileLimits.bytes, description: store.properties.bytes.description }, fileLimits.title, fileLimits.note, fileLimits.name]);
  assert.deepEqual([done.required, done.properties.id.format], [["id"], "uuid"]);
  const description = chatToolList().find(tool => tool.name === "hq_store_file")!.description;
  for (const words of [/only when the founder asks to store a file in HQ/, /Never for passwords, keys or tokens/, /does not take the file/, /hq_file_stored/]) assert.match(description, words);
  // Nothing in a tool's input can carry a file: no field for bytes, base64 or content.
  assert.doesNotMatch(Object.keys(store.properties).join(" "), /content|data|base64|body|file\b/);
  const hello = (await answerChat({ jsonrpc: "2.0", id: 1, method: "initialize" }, (() => { throw new Error("no data needed"); }) as () => ChatDeps)).body!.result as { instructions: string };
  assert.match(hello.instructions, /hq_files lists the files HQ stores\. Use hq_store_file only when the founder asks to store a file in HQ, never for passwords or keys/);
  assert.match(hello.instructions, /hq_file_stored/);
  // The tools reach the files only through hq-files.ts, and never see the storage key.
  for (const file of ["lib/living-map/hq-chat-tools.ts", "lib/living-map/hq-chat-http.ts"]) assert.doesNotMatch(read(file), /THREADFLO_HQ_FILES_KEY|config\.key|\.upload\(|\.remove\(|signDownload/, file);
});

test("a chat gets a signed upload address and sends the bytes itself; HQ lists the file only after it has seen it arrive", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const kit = fakes(), mady = randomUUID(), advik = randomUUID(), mine = chat(kit, mady), theirs = chat(kit, advik);
  const first = key();
  const { text, value: started } = await mine.use("hq_store_file", { key: first, ...slip, item: "module:purchase", mime: "application/pdf" });
  const [row] = kit.rows;
  assert.deepEqual([row.source, row.state, row.created_by, row.chat_key, row.component, row.mime, row.bytes], ["chat", "pending", mady, first, "module:purchase", "application/pdf", slip.bytes]);
  assert.match(row.path, new RegExp(`^job-work/\\d{4}/${row.id}-slip-lot-14\\.pdf$`));
  const address = `https://${project}.supabase.co/storage/v1/object/upload/sign/${defaultBucket}/${row.path}?token=made-up`;
  assert.deepEqual(started.upload, { url: address, method: "PUT", headers: { "content-type": "application/pdf", "x-upsert": "false" }, body: started.upload.body, bytes: slip.bytes, validForSeconds: 7200,
    takes: started.upload.takes, curl: `curl --fail -X PUT -H 'content-type: application/pdf' -H 'x-upsert: false' --data-binary @FILE '${address}'` });
  assert.deepEqual([started.file, started.category, started.stored, started.note], [row.id, "Job work slips", false, undefined]);
  assert.match(started.next, /Nothing is stored yet\..*hq_file_stored/);
  // An answer holds the signed address and nothing else of the storage: no key, no second copy of the path, no file.
  assert.ok(!text.startsWith(chatDataNotice));
  assert.deepEqual(Object.keys(started).sort(), ["category", "file", "keepPrivate", "next", "stored", "upload"]);
  assert.equal(text.split(row.path).length, 3, "the path is in the address and in the curl line that repeats it, nowhere else");
  assert.doesNotMatch(text, /sb_secret_|apikey|authorization|Bearer/i);
  assert.deepEqual((await filesView(kit.db, [])).files, []);

  // The same key and the same fields: the same upload, no second row. A key used for another file is refused.
  const again = (await mine.use("hq_store_file", { key: first, ...slip, item: "module:purchase", mime: "application/pdf" })).value;
  assert.deepEqual([again.file, again.upload.url, kit.rows.length], [row.id, address, 1]);
  assert.match(again.note, /already started/);
  assert.match(await mine.refusedBy("hq_store_file", { key: first, ...slip, title: "Another slip" }), /key was already used for a different file.*Nothing was stored/);
  assert.match(await mine.refusedBy("hq_store_file", { key: first, ...slip, item: "module:purchase", bytes: slip.bytes + 1 }), /key was already used/);
  // The other founder's chat has its own keys, and cannot finish this founder's upload.
  const other = (await theirs.use("hq_store_file", { key: first, ...slip })).value;
  assert.notEqual(other.file, row.id);
  assert.match(await theirs.refusedBy("hq_file_stored", { id: row.id }), /no upload of yours/);
  assert.equal(kit.rows.length, 2);

  // The bytes have not arrived: said plainly, nothing listed. Then they arrive at the size HQ was told.
  const early = (await mine.use("hq_file_stored", { id: row.id })).value;
  assert.deepEqual([early.stored, early.problem], [false, "The file’s bytes have not arrived in HQ’s storage."]);
  assert.match(early.next, /same key/);
  kit.objects.set(row.path, slip.bytes);
  // Asked again before it is confirmed: the storage signs no second address for an object that is there.
  const arrived = (await mine.use("hq_store_file", { key: first, ...slip, item: "module:purchase" })).value;
  assert.deepEqual([arrived.file, arrived.upload, arrived.stored], [row.id, undefined, false]);
  assert.match(arrived.next, /hq_file_stored/);
  const done = (await mine.use("hq_file_stored", { id: row.id })).value;
  assert.deepEqual(done, { stored: true, file: row.id, category: "Job work slips", title: slip.title, link: chatOrigin + "/internal/control-room/map?area=logistics#logistics-documents", next: done.next });
  assert.deepEqual((await mine.use("hq_file_stored", { id: row.id })).value.stored, true);
  const kept = (await mine.use("hq_store_file", { key: first, ...slip, item: "module:purchase" })).value;
  assert.deepEqual([kept.stored, kept.upload, kept.file], [true, undefined, row.id]);
  const view = await filesView(kit.db, []);
  assert.deepEqual(view.files.map(file => [file.id, file.source, file.createdBy, file.title]), [[row.id, "chat", mady, slip.title]]);

  // Something else arrived: HQ removes it, keeps nothing, and that key is spent.
  const second = key();
  const wrong = (await mine.use("hq_store_file", { key: second, ...slip, title: "Second slip" })).value;
  const wrongRow = kit.rows.find(item => item.id === wrong.file)!;
  kit.objects.set(wrongRow.path, 7);
  const refusedSize = (await mine.use("hq_file_stored", { id: wrong.file })).value;
  assert.deepEqual([refusedSize.stored, kit.objects.has(wrongRow.path), Boolean(wrongRow.deleted_at)], [false, false, true]);
  assert.match(refusedSize.problem, /not the size hq_store_file was told/);
  assert.match(refusedSize.next, /new key/);
  assert.match(await mine.refusedBy("hq_file_stored", { id: wrong.file }), /no upload of yours/);
  assert.match(await mine.refusedBy("hq_store_file", { key: second, ...slip, title: "Second slip" }), /key was already used/);
  assert.equal((await filesView(kit.db, [])).files.length, 1);

  // The storage cannot be reached: nothing is added.
  const before = kit.rows.length;
  const down = chat(kit, mady, { storage: { ...kit.storage, signUpload: async () => { throw new StorageFailure("unreachable"); } } });
  const errors = console.error; console.error = () => undefined;
  try { assert.match(await down.refusedBy("hq_store_file", { key: key(), ...slip }), /couldn’t reach its file storage.*Nothing was stored/); } finally { console.error = errors; }
  assert.equal(kit.rows.length, before);
});

test("what a chat says about a file is checked like the page's fields: limits, the secret screen, map items, and a founder HQ knows", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const kit = fakes(), mady = randomUUID(), mine = chat(kit, mady);
  for (const [fields, words] of [
    [{ title: "Hunter2024!" }, /looks like a password/], [{ note: "PIN: 4821" }, /looks like a password/], [{ title: "key ghp_" + "a".repeat(36) }, /looks like a password/],
    [{ bytes: fileLimits.bytes + 1 }, /larger than 50 MB/], [{ bytes: 0 }, /exact size/], [{ bytes: 1.5 }, /exact size/], [{ bytes: "20480" }, /exact size/],
    [{ category: "bills" }, /category must be one of: supplier-bills/], [{ title: "" }, /title is empty/], [{ title: "t".repeat(121) }, /at most 120 characters/], [{ note: "n".repeat(241) }, /at most 240/],
    [{ name: "" }, /Check the fields/], [{ name: "n".repeat(201) + ".pdf" }, /Check the fields/], [{ name: 7 }, /name must be text/], [{ item: "module:nothing" }, /no map item with that id/],
    [{ key: "short" }, /key must be a new random id/], [{ mime: 7 }, /mime must be/], [{ path: "company/2020/mine" }, /does not know one of the fields/], [{ content: "JVBERi0=" }, /does not know one of the fields/],
  ] as const) assert.match(await mine.refusedBy("hq_store_file", { key: key(), ...slip, ...fields }), words, JSON.stringify(fields));
  kit.used.add = 0;
  for (const id of ["", "x", 7, undefined]) assert.match(await mine.refusedBy("hq_file_stored", { id }), /id must be the file id/);
  assert.match(await mine.refusedBy("hq_file_stored", { id: randomUUID() }), /no upload of yours/);
  assert.match(await mine.refusedBy("hq_files", { category: "bills" }), /category must be one of/);
  assert.match(await mine.refusedBy("hq_files", { query: "key ghp_" + "a".repeat(36) }), /looks like a password/);
  assert.deepEqual([kit.rows, kit.log], [[], []]);
  // A camera's file name reads like a password to the screen. As on the page it is not refused: HQ keeps the title as the name.
  const photo = (await mine.use("hq_store_file", { key: key(), category: "product-photos", title: "Blue silk saree", name: "IMG_4821.jpg", bytes: 900 })).value;
  assert.deepEqual([kit.rows[0].name, kit.rows[0].mime, photo.upload.headers["content-type"]], ["Blue silk saree.jpg", "image/jpeg", "image/jpeg"]);
  // A page is kept as plain bytes, and a claimed type counts only for a name without an extension.
  const page = (await mine.use("hq_store_file", { key: key(), ...slip, name: "page.html", mime: "text/html" })).value;
  assert.equal(page.upload.headers["content-type"], plainBytes);
  assert.equal((await mine.use("hq_store_file", { key: key(), ...slip, name: "scan", mime: "application/pdf" })).value.upload.headers["content-type"], "application/pdf");
  // A connection HQ cannot tie to a founder's account stores nothing.
  const count = kit.rows.length;
  kit.used.add = 0;
  for (const founder of ["mady", "", "not-a-uuid"]) {
    const nobody = chat(kit, founder);
    assert.match(await nobody.refusedBy("hq_store_file", { key: key(), ...slip }), /can’t tell which founder’s account.*Nothing was stored/);
    assert.match(await nobody.refusedBy("hq_file_stored", { id: randomUUID() }), /can’t tell which founder’s account/);
  }
  assert.equal(kit.rows.length, count);
});

test("storing counts as adding and listing as reading; a chat that may only draft and read can do both", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const kit = fakes(), mady = randomUUID(), mine = chat(kit, mady);
  const { value } = await mine.use("hq_store_file", { key: key(), ...slip });
  await mine.use("hq_file_stored", { id: value.file });
  await mine.use("hq_files");
  assert.deepEqual(kit.used, { add: 2, read: 1, run: 0 });
  // The same for a connection allowed to queue and approve: storing a file is never counted, or treated, as running a job.
  await chat(kit, mady, {}, true).use("hq_files");
  assert.deepEqual(kit.used, { add: 2, read: 2, run: 0 });
  const rows = kit.rows.length;
  kit.used.add = chatLimits.add;
  assert.match(await mine.refusedBy("hq_store_file", { key: key(), ...slip }), /too many requests/);
  assert.match(await mine.refusedBy("hq_file_stored", { id: value.file }), /too many requests/);
  assert.equal(kit.rows.length, rows);
  await mine.use("hq_files");
  kit.used.read = chatLimits.read;
  assert.match(await mine.refusedBy("hq_files"), /too many requests/);
});

test("hq_files lists what is stored, newest first, by category and by words, thirty at a time", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const kit = fakes(), mady = randomUUID(), advik = randomUUID(), mine = chat(kit, mady);
  mine.people[advik] = "advik";
  assert.deepEqual((await mine.use("hq_files")).value, { files: [], more: 0, summary: "HQ stores no file yet.", link: chatOrigin + "/internal/control-room/map?area=logistics#logistics-documents" });
  const add = async (founder: string, fields: Record<string, unknown>, from: "hq" | "chat" = "hq") => {
    const started = from === "chat" ? await startChatUpload(kit.db, kit.storage, founder, key(), { fields: { ...bill, ...fields } }) : await startUpload(kit.db, kit.storage, founder, { fields: { ...bill, ...fields } });
    const row = kit.rows.find(item => item.id === started.id)!;
    kit.objects.set(row.path, row.bytes);
    await finishUpload(kit.db, kit.storage, founder, { id: started.id });
    return row;
  };
  const meera = await add(advik, { component: "module:purchase" });
  const deck = await add(mady, { category: "pitch", title: "Investor deck, December", note: null, name: "deck-dec.pptx", bytes: 1_048_576 }, "chat");
  const slack = await add(advik, { category: "job-work", title: "Karigar slip", note: "Lot 14 zari", name: "slip.jpg", bytes: 900 });
  slack.source = "slack";
  // A pending upload and a deleted file are never listed.
  await startUpload(kit.db, kit.storage, mady, { fields: { ...bill, title: "Not sent yet" } });
  const { text, value: all } = await mine.use("hq_files");
  assert.ok(text.startsWith(chatDataNotice + "\n"));
  assert.deepEqual(all.files, [
    { id: slack.id, category: "Job work slips", title: "Karigar slip", note: "Lot 14 zari", item: null, name: "slip.jpg", bytes: 900, from: "Slack", by: "Advik", added: "2026-12-25" },
    { id: deck.id, category: "Pitch and investors", title: "Investor deck, December", note: null, item: null, name: "deck-dec.pptx", bytes: 1_048_576, from: "a chat", by: "this founder", added: "2026-12-25" },
    { id: meera.id, category: "Supplier bills", title: bill.title, note: bill.note, item: "Purchase", name: bill.name, bytes: bill.bytes, from: "HQ", by: "Advik", added: "2026-12-25" },
  ]);
  assert.deepEqual([all.more, all.summary, all.problem], [0, undefined, undefined]);
  // Never where the bytes are, a link that opens them, or an account id.
  assert.ok(!text.includes(meera.path) && !text.includes("token=") && !text.includes(advik) && !text.includes(mady));
  const found = async (args: Record<string, unknown>) => (await mine.use("hq_files", args)).value.files.map((file: { id: string }) => file.id);
  assert.deepEqual(await found({ category: "pitch" }), [deck.id]);
  assert.deepEqual(await found({ query: "ZARI" }), [slack.id]);                         // the note
  assert.deepEqual(await found({ query: "deck-dec" }), [deck.id]);                      // the file name
  assert.deepEqual(await found({ query: "meera november" }), [meera.id]);               // every word, in the title
  assert.deepEqual(await found({ query: "meera december" }), []);
  assert.deepEqual(await found({ category: "job-work", query: "meera" }), []);
  assert.deepEqual((await mine.use("hq_files", { query: "nothing like it" })).value.summary, "No stored file matches.");
  // Text other people wrote is returned as data, one bounded line, with anything that looks like a secret withheld.
  slack.note = "the key is ghp_" + "a".repeat(36);
  assert.match((await mine.use("hq_files", { category: "job-work" })).value.files[0].note, /^\[withheld/);
  for (let index = 0; index < chatLimits.files; index++) await add(mady, { category: "screens", title: "Screen " + index, name: `screen-${index}.png`, bytes: 100 + index });
  const many = (await mine.use("hq_files")).value;
  assert.deepEqual([many.files.length, many.more, many.files[0].title], [chatLimits.files, 3, "Screen " + (chatLimits.files - 1)]);
  assert.deepEqual([(await mine.use("hq_files", { category: "screens" })).value.more, (await mine.use("hq_files", { query: "screen" })).value.files.length], [0, chatLimits.files]);
});

test("before migration 019, before 018, or without the storage settings, a chat is told what is missing and no query fails", async t => {
  forgetFilesStored(); t.after(forgetFilesStored);
  const mady = randomUUID(), names = ["THREADFLO_HQ_FILES_URL", "THREADFLO_HQ_FILES_KEY"];
  // 018 is applied, 019 is not: the page and Slack's table work as before, a chat lists, and storing from a chat says what is missing.
  const old = fakes({ chats: false }), mine = chat(old, mady);
  const { id } = await startUpload(old.db, old.storage, mady, { fields: bill });
  old.objects.set(old.rows[0].path, bill.bytes);
  await finishUpload(old.db, old.storage, mady, { id });
  assert.deepEqual((await mine.use("hq_files")).value.files.map((file: { id: string; from: string }) => [file.id, file.from]), [[id, "HQ"]]);
  assert.ok(old.asked.every(sql => !sql.includes("chat_key")), "the page's path never names the new column");
  const said = await mine.refusedBy("hq_store_file", { key: key(), ...slip });
  assert.match(said, /^Storing files from a chat isn’t set up on this HQ yet: its database is missing migration 019\. .*Logistics → Documents\. Nothing was stored\.$/);
  await assert.rejects(startChatUpload(old.db, old.storage, mady, key(), { fields: bill }), refused("chats_unstored"));
  assert.deepEqual([old.rows.length, old.asked.filter(sql => sql.includes("chat_key")).every(sql => sql.includes("information_schema.columns"))], [1, true]);
  // What was started on the page can still be confirmed and is unaffected.
  assert.deepEqual((await mine.use("hq_file_stored", { id })).value.stored, true);
  // Once 019 is seen it is not asked about again.
  forgetFilesStored();
  const ready = fakes();
  await startChatUpload(ready.db, ready.storage, mady, key(), { fields: bill });
  await startChatUpload(ready.db, ready.storage, mady, key(), { fields: bill });
  assert.equal(ready.asked.filter(sql => sql.includes("information_schema.columns")).length, 1);

  // No files table at all (before 018): the existing words, nothing listed, nothing written, and only the two quiet questions asked.
  forgetFilesStored();
  const bare = fakes({ table: false }), none = chat(bare, mady, { missing: names });
  const empty = (await none.use("hq_files")).value;
  assert.deepEqual([empty.files, empty.more, empty.problem, empty.summary], [[], 0, setupProblem({ stored: false, missing: names }), undefined]);
  assert.equal(await none.refusedBy("hq_store_file", { key: key(), ...slip }), setupProblem({ stored: false, missing: names }) + " Nothing was stored.");
  assert.match(await none.refusedBy("hq_file_stored", { id: randomUUID() }), /migration 018/);
  assert.ok(bare.asked.every(sql => sql.includes("to_regclass") || sql.startsWith("INSERT INTO threadflo_hq.chat_limits")));
  assert.deepEqual([bare.rows, bare.log], [[], []]);

  // The table is there and the settings are not: the list is still shown with what is missing, and nothing can be stored.
  forgetFilesStored();
  const unset = chat(old, mady, { storage: null, missing: names });
  const listed = (await unset.use("hq_files")).value;
  assert.deepEqual([listed.files.length, listed.problem], [1, setupProblem({ stored: true, missing: names })]);
  forgetFilesStored();
  const set = fakes(), without = chat(set, mady, { storage: null, missing: names });
  assert.equal(await without.refusedBy("hq_store_file", { key: key(), ...slip }), setupProblem({ stored: true, missing: names }) + " Nothing was stored.");
  assert.match(await without.refusedBy("hq_file_stored", { id: randomUUID() }), /THREADFLO_HQ_FILES_URL and THREADFLO_HQ_FILES_KEY are missing/);
  assert.deepEqual([set.rows, set.log], [[], []]);
  // The database cannot be read: said as a failure, not as an empty HQ.
  const errors = console.error; console.error = () => undefined;
  try {
    forgetFilesStored();
    const broken = { ...set, db: { query: async (sql: string, params: unknown[]) => { if (sql.includes("chat_limits")) return (set.db as unknown as { query: (sql: string, params: unknown[]) => Promise<unknown> }).query(sql, params);
      throw Object.assign(new Error("made-up outage"), { code: "08006" }); } } as unknown as Pool };
    assert.match(await chat(broken, mady).refusedBy("hq_files"), /couldn’t read that right now/);
  } finally { console.error = errors; }
});

test("019 only adds to the files table, can be run twice on a table with rows, and 018 is as it was applied", () => {
  const migration = read("supabase/hq/019_files_from_chats.sql"), sql = migration.split("\n").filter(line => !line.trimStart().startsWith("--")).join("\n");
  assert.ok(!/\b(drop table|drop column|truncate|delete from|update threadflo_hq|create table|alter table threadflo_hq\.(?!files\b))/i.test(sql));
  assert.match(sql, /^begin;[\s\S]*commit;\s*$/);
  assert.match(sql, /add column if not exists chat_key text;/);
  assert.match(sql, /create unique index if not exists files_chat_key on threadflo_hq\.files \(created_by, chat_key\) where chat_key is not null;/);
  // Every constraint it adds is first dropped by the same name, so a second run changes nothing; and it drops no other.
  const dropped = [...sql.matchAll(/drop constraint if exists (\w+);\s*alter table threadflo_hq\.files add constraint (\w+) check/g)].map(match => [match[1], match[2]]);
  assert.deepEqual(dropped, [["files_source_check", "files_source_check"], ["files_chat_key_check", "files_chat_key_check"], ["files_chat_source_check", "files_chat_source_check"]]);
  assert.equal([...sql.matchAll(/drop constraint/g)].length, 3);
  assert.equal([...sql.matchAll(/add constraint/g)].length, 3);
  assert.match(sql, /check \(source in \('hq', 'slack', 'chat'\)\)/);
  assert.match(sql, /check \(\(source = 'chat'\) = \(chat_key is not null\)\)/);
  assert.match(sql, /revoke all on threadflo_hq\.files from public, anon, authenticated, service_role/);
  assert.match(sql, /grant select, insert, update \(category, title, note, component, state, updated_by, updated_at, deleted_by, deleted_at\)\s+on threadflo_hq\.files to threadflo_hq_writer/);
  assert.doesNotMatch(sql, /grant [^;]*\b(delete|chat_key|source)\b/i);
  // 018 is already applied on the hosted database: it still says what it said, and its Slack rule is not touched by 019.
  const first = read("supabase/hq/018_files.sql");
  assert.match(first, /source text not null check \(source in \('hq', 'slack'\)\),/);
  assert.match(first, /check \(\(source = 'slack'\) = \(slack_file is not null\)\),/);
  assert.doesNotMatch(first, /chat/);
  assert.doesNotMatch(sql, /slack_file|files_check\b/);
  // The page says where a file came from, and both guides say how a chat stores one.
  assert.deepEqual(["hq", "slack", "chat", "x"].map(sourceLabel), ["Uploaded in HQ", "From Slack", "From a chat", "Uploaded in HQ"]);
  assert.match(read("app/internal/control-room/map/logistics-files.tsx"), /sourceLabel\(file\.source\)/);
  const guide = read("docs/architecture/hq-files.md"), connector = read("docs/architecture/hq-chat-connector.md");
  for (const word of ["## From a chat", "019_files_from_chats.sql", "hq_store_file", "hq_file_stored", "hq_files", "two hours", "one object", "curl --fail -X PUT"]) assert.ok(guide.includes(word), word);
  for (const word of ["hq_files", "hq_store_file", "hq_file_stored", "019_files_from_chats.sql", "hq-files.md"]) assert.ok(connector.includes(word), word);
});
