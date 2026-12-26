// npm run test:vyapar-import. The reader is compared with SQLite itself; everything else uses a made-up shop.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gstinState } from "@/lib/tax/gst";
import { prepareMasterCsv } from "@/lib/server/master-csv-validation";
import type { MasterImport } from "@/lib/threadflo/master-csv";
import { BackupError, openBackup, UnknownBackup } from "@/lib/vyapar/backup";
import { bring, check, tally, type Send } from "@/lib/vyapar/bring";
import { makeLists, partsOf, priceKinds, roleOf, sheetToCheck, type Choices } from "@/lib/vyapar/lists";
import { outline, readShop } from "@/lib/vyapar/shop";
import { readSqlite } from "@/lib/vyapar/sqlite";
import { madeUpShop, sqliteFile, zip } from "./made-up";

const blob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]), shopOf = async (file: Uint8Array) => readShop(readSqlite(await openBackup(blob(file))));
let seed = 7; const any = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
const value = () => [null, any(250) - 125, any(60000) - 30000, any(2 ** 23) - 2 ** 22, any(2 ** 30) * 2 - 2 ** 30, any(2 ** 30) * 2 ** 14 * (any(2) ? 1 : -1), Number.MAX_SAFE_INTEGER - any(1000), any(1e6) / 7, `नमस्ते ₹${"x".repeat(any(40))}`, "ab₹".repeat(any(9000)), new Uint8Array(any(20000)).map(() => any(256)), any(2)][any(12)];

test("the reader gives the same rows as SQLite, for every page size and text encoding", () => {
  for (const [size, encoding] of [[512, "UTF-8"], [4096, "UTF-8"], [1024, "UTF-16le"], [65536, "UTF-16be"]] as const) {
    const dir = mkdtempSync(join(tmpdir(), "vyapar-")), path = join(dir, "a.vyp"), db = new DatabaseSync(path);
    try {
      db.exec(`pragma page_size=${size}; pragma encoding='${encoding}'; create table "odd ""name("(id INTEGER PRIMARY KEY, "a,b" text default 'it''s (ok)', [c d] numeric(10,2), \`e\` blob, -- a note, with (this
        f real /* , */ default 2.5, constraint u unique(f, id)); create table plain(x, y integer, z text); create table keyed(k INTEGER, v text, PRIMARY KEY(k)); create table notalias(k INT PRIMARY KEY, v text); create table other(a text primary key, b) without rowid;
        create table sums(a integer, b integer generated always as (a * 2) virtual, c text, d integer as (a + 1) stored); create view v as select * from plain; begin`);
      const odd = db.prepare(`insert into "odd ""name("(id,"a,b",[c d],e,f) values(?,?,?,?,?)`), plain = db.prepare("insert into plain values(?,?,?)"), keyed = db.prepare("insert into keyed values(?,?)"), not = db.prepare("insert into notalias values(?,?)"), sums = db.prepare("insert into sums(a,c) values(?,?)");
      for (let i = 0; i < 300; i++) { odd.run(any(5) ? null : i * 1000 - 5000, value(), value(), value(), any(1e6) / 3 + i); plain.run(value(), value(), value()); not.run(i, `n${i}`); sums.run(i, `s${i}`); }
      for (let i = 0; i < 4000; i++) keyed.run(i * 7 - 50, "m".repeat(any(60)));
      db.exec("commit; delete from plain where rowid % 5 = 0; alter table plain add column added text default 'later'; alter table plain add column amount integer default -7; insert into plain(x,added,amount) values(1,'now',2)");
      const tables = readSqlite(readFileSync(path)); assert.deepEqual(tables.map((t) => t.name).sort(), ["keyed", "notalias", 'odd "name(', "plain", "sums"]);
      for (const t of tables) {
        const q = (name: string) => `"${name.replaceAll('"', '""')}"`, want = db.prepare(`select ${t.columns.map(q)} from ${q(t.name)} order by rowid`); want.setReadBigInts(true);
        const same = (rows: Iterable<Record<string, unknown>>) => [...rows].map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "bigint" ? Number(v) : v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v])));
        assert.deepEqual(same(t.rows()), same(want.all() as Record<string, unknown>[]), `${size} ${encoding} ${t.name}`);
      }
      db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test("a damaged, locked or wrong file is refused in plain words and never hangs", async () => {
  const good = sqliteFile(madeUpShop), backup = zip([{ name: "photo.jpg", bytes: Buffer.alloc(50_000, 1) }, { name: "1.vyp", bytes: good }]);
  for (const file of [good, backup, zip([{ name: "1.vyp", bytes: good, store: true }])]) assert.equal((await shopOf(file)).name, "Made Up Sarees");
  const refused = async (file: Uint8Array, why: RegExp) => assert.rejects(shopOf(file), (e: Error) => e instanceof BackupError && why.test(e.message));
  await refused(Buffer.from("Name,Phone\nA,1"), /not a Vyapar backup/); await refused(new Uint8Array(0), /not a Vyapar backup/); await refused(zip([{ name: "notes.txt", bytes: Buffer.alloc(900, 65) }]), /no Vyapar shop/); await refused(zip([{ name: "1.vyp", bytes: Buffer.alloc(9000, 65) }]), /this version of Vyapar/);
  await refused(zip([{ name: "1.vyp", bytes: good, locked: true }]), /password/); await refused(backup.subarray(0, backup.length - 400), /damaged/); await refused(zip([{ name: "1.vyp", bytes: good, lie: good.length - 5000 }]), /damaged/); await refused(zip([{ name: "1.vyp", bytes: good, lie: 900 * 1024 * 1024 }]), /too large/);
  for (let i = 0; i < 400; i++) { const bad = Buffer.from(good); for (let j = 0; j <= any(4); j++) bad[any(bad.length)] = any(256); try { readShop(readSqlite(any(4) ? bad : bad.subarray(0, any(bad.length)))); } catch (e) { assert.ok(e instanceof BackupError || e instanceof RangeError, String(e)); } }
});

test("a layout we do not know is refused, and what is copied for us holds no shop data", () => {
  const file = sqliteFile((db) => db.exec("create table goods(title text, rate real); insert into goods values('Secret saree', 4500)"));
  assert.throws(() => readShop(readSqlite(file)), (e: Error) => e instanceof UnknownBackup && e.outline === "goods: title, rate" && !/Secret|4500/.test(e.outline));
  assert.doesNotMatch(outline(readSqlite(sqliteFile(madeUpShop))), /Maroon|Anita|98000/);
});

const all: Choices = { items: true, customers: true, suppliers: true, price: { "2": "add", "1": "with" }, others: "leave" };
const rowsOf = (kind: "items" | "customer" | "supplier", choose: Choices, shop: Awaited<ReturnType<typeof shopOf>>) => { const part = partsOf(makeLists(shop, choose).lists).find((p) => p.kind === kind); return part ? prepareMasterCsv(kind, part.csv).rows : []; };

test("items and people come across as Vyapar had them; history, stock and headings stay behind", async () => {
  const shop = await shopOf(zip([{ name: "1.vyp", bytes: sqliteFile(madeUpShop) }]));
  assert.deepEqual([shop.items.length, shop.sales, shop.purchases, shop.aside.map((a) => `${a.why} ${a.name}`).sort()], [6, 4, 2, ["hidden Sample swatch", "service Fall and pico", "service Shop rent", "walk-in Cash Sale"]]);
  assert.deepEqual(shop.people.map((p) => [p.name, roleOf(p, "leave").customer, roleOf(p, "leave").supplier]), [["Anita Made-up", true, false], ["Both Ways Boutique", true, true], ["Example Weavers", false, true], ["No Deals Yet", false, false], ["Sunita Made-up", true, false]]);

  // Each way of marking a price is asked about on its own, with an item that has a GST rate.
  assert.deepEqual(priceKinds(shop).map((k) => [k.kind, k.count, k.example.name, k.noRate]), [["2", 4, "Green cotton saree", 1], ["1", 2, "=Bandhani suit set", 0]]);
  const items = Object.fromEntries(rowsOf("items", all, shop).map((r) => { assert.equal(r.issue, ""); return [r.name, r.document as Record<string, unknown>]; }));
  assert.deepEqual(Object.keys(items).length, 6);
  assert.deepEqual([items["Maroon silk saree"].price, items["Maroon silk saree"].code, items["Maroon silk saree"].category, items["Maroon silk saree"].hsn, items["Maroon silk saree"].unit], [4725, "SR-101", "Saree", "500720", "pcs"]);
  assert.equal(items['Ivory "party" kurti, long'].price, 1994.48); assert.equal(items["=Bandhani suit set"].price, 3200); assert.equal(items["=Bandhani suit set"].category, "Uncategorised"); assert.equal(items["Lining cloth"].unit, "m"); assert.equal(items["Green cotton saree"].unit, "pcs");
  assert.deepEqual([items["Blue organza dupatta"].price, items["Blue organza dupatta"].hsn], [null, ""]);
  assert.ok(rowsOf("items", { ...all, price: {} }, shop).every((r) => (r.document as { price?: number | null }).price === null), "an unanswered question never becomes a price");

  const customers = rowsOf("customer", all, shop), suppliers = rowsOf("supplier", all, shop); for (const r of [...customers, ...suppliers]) assert.equal(r.issue, "");
  assert.deepEqual(customers.map((r) => r.name), ["Anita Made-up", "Both Ways Boutique", "Sunita Made-up"]); assert.deepEqual(suppliers.map((r) => r.name), ["Both Ways Boutique", "Example Weavers"]);
  assert.ok(suppliers[1].values.includes("033-40000003")); assert.ok(customers[2].values.includes("9800000002")); assert.ok(customers[0].values.includes("19"), "West Bengal");
  const other = rowsOf("customer", { ...all, others: "customer" }, shop).find((r) => r.name === "No Deals Yet")!; assert.equal(other.issue, ""); assert.match(other.values.at(-1)!, /Phone there: 12345\. GSTIN there: 19BADGSTIN\./);
  assert.deepEqual(makeLists(shop, { ...all, others: "customer" }).without.map((w) => `${w.what} ${w.name}`), ["price Blue organza dupatta", "hsn Blue organza dupatta", "gstin No Deals Yet", "phone No Deals Yet"]);

  const sheet = sheetToCheck(shop).map((r) => r.join("|")); assert.ok(sheet.includes("Maroon silk saree|SR-101|pcs|6|") && sheet.includes("Lining cloth||m|120.5|")); assert.ok(sheet.includes("Anita Made-up|9800000001|1500||") && sheet.includes("Example Weavers|033-40000003||8200|"));
  assert.ok(!partsOf(makeLists(shop, all).lists).some((p) => /3100|8200|1500|120\.5/.test(p.csv)), "what the shop paid, its stock and its balances never leave the device");
});

test("balances read the right way round whichever sign Vyapar uses", () => {
  const shop = readShop(readSqlite(sqliteFile((db) => { madeUpShop(db); db.exec("update kb_names set amount=-amount"); })));
  assert.deepEqual(shop.people.filter((p) => p.balance).map((p) => [p.name, p.balance]), [["Anita Made-up", 1500], ["Both Ways Boutique", 250], ["Example Weavers", -8200]]);
});

test("a dropped connection carries on, and the same backup again adds nothing twice", async () => {
  const shop = readShop(readSqlite(sqliteFile((db) => { madeUpShop(db); const more = db.prepare("insert into kb_items(item_name,item_sale_unit_price) values(?,?)"); for (let i = 0; i < 450; i++) more.run(`Made-up kurti ${i}`, 500 + i); })));
  const saved = new Map<string, MasterImport>(), added: string[] = []; let calls = 0, drop = 9;
  const server: Send = async (part, action) => {
    if (++calls === drop) throw Error("dropped");
    const got = saved.get(part.id) ?? { id: part.id, kind: part.kind, file: part.file, confirmed: false, rows: prepareMasterCsv(part.kind, part.csv).rows.map((r) => ({ number: r.number, name: r.name, state: r.issue ? "correction" as const : "pending" as const, reason: r.issue || null, id: null })) };
    if (action === "confirm") { got.confirmed = true; for (const r of got.rows.filter((x) => x.state === "pending").slice(0, 20)) { r.state = "created"; added.push(`${part.kind} ${r.name}`); } }
    saved.set(part.id, got); return structuredClone(got);
  };
  const parts = partsOf(makeLists(shop, all).lists); assert.deepEqual(parts.map((p) => `${p.kind} ${p.rows}`), ["supplier 2", "customer 3", "items 200", "items 200", "items 56"]);
  const first = await check("shop", parts, server, () => {}); assert.equal(added.length, 0, "checking saves nothing"); await assert.rejects(bring(first, server, () => {}), /dropped/);
  drop = -1; const checked = await check("shop", parts, server, () => {}), again = await bring(checked, server, () => {});
  assert.equal(added.length, 461); assert.equal(new Set(added).size, 461); assert.equal(tally(checked).reduce((n, t) => n + t.already + t.fresh, 0), 461);
  assert.deepEqual(tally(again, checked).map((t) => [t.kind, t.made + t.already, t.fresh, t.look.length]), [["items", 456, 0, 0], ["customer", 3, 0, 0], ["supplier", 2, 0, 0]]); assert.equal(tally(again, checked)[2].made, 0, "what was added before the connection dropped is not counted as new");
  const elsewhere = await check("another shop", parts, server, () => {}); assert.notEqual(elsewhere[0].part.id, again[0].part.id);
});

test("made-up GSTINs in the sample are the shape the app expects", () => assert.deepEqual(["09AAACE1234F1ZT", "19AAACB1234F1ZX"].map(gstinState), ["09", "19"]));
