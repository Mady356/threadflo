// Short piece codes: the real database change, the lookup, what a barcode gun types, and a printed label read back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";
import { PGlite } from "@electric-sql/pglite";
import { BinaryBitmap, Code128Reader, HybridBinarizer, RGBLuminanceSource } from "@zxing/library";
import { chromium } from "@playwright/test";
import { getCode128Bars } from "../lib/scannable-codes";
import { fitLabelText, PRODUCT_LABEL_PAPERS, productLabelV1 } from "../lib/bridge/labels";
import { forgetPieceCodes, fullPieceCode, shortPieceCode } from "../lib/scanner/piece-code";

const MIGRATION = "supabase/migrations/20261225120000_short_piece_codes.sql", uf = (n: number) => `UF-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
test("every piece gets one short code, old and new, and keeps it", async () => {
  const pg = new PGlite(), all = async () => (await pg.query("select code,barcode from piece_codes order by barcode")).rows as { code: string; barcode: string }[];
  await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated, service_role; create table inventory_units(id serial primary key, barcode text, quantity numeric default 1, metadata jsonb default '{}'::jsonb);
    insert into inventory_units(barcode,metadata) values('${uf(1)}','{"physicalIdentityVersion":1}'),('${uf(1)}','{"physicalIdentityVersion":"1"}'),('${uf(2)}','{"physicalIdentityVersion":1}'),('LOT-9','{}'),(null,'{}');`);
  await pg.exec(readFileSync(MIGRATION, "utf8"));
  const before = await all(); assert.deepEqual(before.map((r) => r.barcode), [uf(1), uf(2)]); for (const r of before) assert.equal(shortPieceCode(r.code), r.code);
  await pg.exec(`insert into inventory_units(barcode,metadata) select 'UF-new-'||n,'{"physicalIdentityVersion":1}' from generate_series(1,3000) n; insert into inventory_units(barcode) values('UF-late'),('LOT-10');`);
  assert.equal((await all()).length, 3002);
  // Marked as a piece later; split into another row; sold: still one code.
  await pg.exec(`update inventory_units set metadata='{"physicalIdentityVersion":1}' where barcode='UF-late'; update inventory_units set quantity=0 where barcode='${uf(2)}'; insert into inventory_units(barcode,metadata) values('${uf(2)}','{"physicalIdentityVersion":1}');`);
  const after = await all(); assert.equal(after.length, 3003); assert.equal(new Set(after.map((r) => r.code)).size, 3003);
  for (const r of before) assert.equal(after.find((x) => x.barcode === r.barcode)!.code, r.code);
  for (const role of ["anon", "authenticated"]) { await assert.rejects(pg.exec(`set role ${role}; select * from piece_codes`)); await pg.exec(`reset role; set role ${role}`); await assert.rejects(pg.query("select give_piece_code('UF-x')")); await pg.exec("reset role"); }
  await pg.exec("set role service_role"); await pg.query("select * from piece_codes limit 1"); await assert.rejects(pg.query("delete from piece_codes")); await pg.exec("reset role");
  // The app's server adds stock without being able to write codes itself: the piece still gets one.
  await pg.exec("grant usage on all sequences in schema public to service_role; set role service_role");
  await pg.query(`insert into inventory_units(barcode,metadata) values('UF-by-server','{"physicalIdentityVersion":1}')`); await pg.query("update inventory_units set metadata=metadata||'{\"pieceRevision\":2}' where barcode='UF-by-server'");
  assert.equal((await pg.query("select 1 from piece_codes where barcode='UF-by-server'")).rows.length, 1); await pg.exec("reset role");
});

test("a short code becomes the permanent one; every other code passes through untouched", async () => {
  const asked: string[] = [], http = (status: number, body: object) => (async (url: any) => { asked.push(String(url)); return Response.json(body, { status }); }) as typeof fetch;
  forgetPieceCodes();
  for (const other of [uf(1), "LHG-2231-MRN", "TF-TEST-0001", "TF7K0M9Q", "TF7K3M9", "https://app/products/1", ""]) assert.equal(await fullPieceCode(other, undefined, http(500, {})), other);
  assert.equal(asked.length, 0);
  assert.equal(await fullPieceCode(" tf7k3m9q ", undefined, http(200, { barcode: uf(1) })), uf(1)); assert.equal(await fullPieceCode("TF7K3M9Q", undefined, http(500, {})), uf(1)); assert.deepEqual(asked, ["/api/scanner/piece?code=TF7K3M9Q"]);
  assert.equal(await fullPieceCode("TF7K3M9R", undefined, http(404, {})), "TF7K3M9R"); // another business's piece, or none
  await assert.rejects(fullPieceCode("TF7K3M9T", undefined, http(503, {})), /Check your connection/);
  forgetPieceCodes(); assert.equal(await fullPieceCode("TF7K3M9Q", undefined, http(404, {})), "TF7K3M9Q");
});

test("the printed barcode reads back at every size, on common printers, even blurred", async () => {
  const code = "TF7K3M9Q", { bars, width } = getCode128Bars(code);
  for (const paper of PRODUCT_LABEL_PAPERS) for (const dpi of [203, 300]) {
    const layout = productLabelV1(paper), e = layout.elements.find((x) => x.type === "barcode")!; assert.equal(e.type, "barcode"); if (e.type !== "barcode") continue;
    const dots = (mm: number) => Math.round((mm * dpi) / 25.4), W = dots(layout.widthMm), dot = Math.floor(dots(e.w) / width), x = dots(e.x), row = new Uint8ClampedArray(W).fill(255);
    assert.ok(dot >= 2 && (dot / dpi) * 25.4 >= 0.24, `${paper} ${dpi}`); assert.ok(x >= 10 * dot && W - x - width * dot >= 10 * dot, "white space on both sides");
    for (const b of bars) row.fill(20, x + b.x * dot, x + (b.x + b.width) * dot);
    const read = (line: Uint8ClampedArray) => { const all = new Uint8ClampedArray(line.length * 40); for (let y = 0; y < 40; y++) all.set(line, y * line.length); return new Code128Reader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(all, line.length, 40)))).getText(); };
    assert.equal(read(row), code);
    assert.equal(read(row.map((v, i) => (v * 2 + (row[i - 1] ?? 255) + (row[i + 1] ?? 255)) / 4)), code);
    assert.equal(fitLabelText(layout, { piece_code: code, item_name: "x".repeat(90) }).piece_code, code);
  }
});

test("a barcode gun works in any search box, Enter included, and other boxes are left alone", async () => {
  const js = (await build({ stdin: { contents: `import {watchShortCodes} from './components/scanner/ShortPieceCodes'; import {createElement as h,useState} from 'react'; import {createRoot} from 'react-dom/client';
    const wait=ms=>new Promise(r=>setTimeout(r,ms)); watchShortCodes(document, async c=>{await wait(150); if(c.toUpperCase()==='TF7K3M9T')throw Error('offline'); return c.toUpperCase()==='TF7K3M9Q'?'UF-long':c;});
    window.entered=[];window.sent=[]; const Box=({name,label})=>{const [v,set]=useState('');return h('input',{'data-t':name,placeholder:label,value:v,onChange:e=>set(e.target.value),onKeyDown:e=>{if(e.key==='Enter')window.entered.push(name+':'+v)}});};
    createRoot(document.getElementById('r')).render(h('div',null,h(Box,{name:'a',label:'Search or scan piece'}),h(Box,{name:'b',label:'Item code'}),h('form',{onSubmit:e=>{e.preventDefault();window.sent.push(new FormData(e.target).get('q'))}},h('input',{name:'q','data-t':'c',placeholder:'Scan barcode'}))));`, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, format: "iife", alias: { "@": process.cwd() }, define: { "process.env.NODE_ENV": '"test"' }, external: ["@/lib/auth"], plugins: [{ name: "auth", setup(b) { b.onResolve({ filter: /lib\/auth$/ }, () => ({ path: "auth", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const useAuth=()=>({user:null})" })); } }] })).outputFiles[0].text;
  // Playwright's own browser, else the Chrome that GitHub's machines have, else a copy of Playwright installed outside the project.
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" })).catch(async () => (await import("node:module")).createRequire("/")("playwright").chromium.launch() as ReturnType<typeof chromium.launch>);
  try {
    const page = await browser.newPage(); await page.setContent('<div id="r"></div>'); await page.addScriptTag({ content: js });
    const box = (t: string) => page.locator(`[data-t=${t}]`), gun = async (t: string, code: string) => { await box(t).fill(""); await box(t).focus(); await page.keyboard.type(code); await page.keyboard.press("Enter"); await page.waitForTimeout(400); };
    await gun("a", "TF7K3M9Q"); assert.equal(await box("a").inputValue(), "UF-long"); assert.deepEqual(await page.evaluate("entered"), ["a:UF-long"]);
    await gun("a", "LHG-22"); assert.equal(await box("a").inputValue(), "LHG-22"); await gun("a", "TF7K3M9T"); assert.equal(await box("a").inputValue(), "TF7K3M9T"); // offline: what was typed stays
    assert.deepEqual(await page.evaluate("entered"), ["a:UF-long", "a:LHG-22", "a:TF7K3M9T"]);
    await gun("b", "TF7K3M9Q"); assert.equal(await box("b").inputValue(), "TF7K3M9Q"); // an item's own code
    await gun("c", "TF7K3M9Q"); assert.deepEqual(await page.evaluate("sent"), ["UF-long"]);
    await box("a").fill("TF7K3M9Q"); await box("a").fill("TF7K3M9QX"); await page.waitForTimeout(400); assert.equal(await box("a").inputValue(), "TF7K3M9QX"); // they typed on
  } finally { await browser.close(); }
});
