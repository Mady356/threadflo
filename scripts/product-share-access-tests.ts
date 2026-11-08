import assert from "node:assert/strict";
import { Pool } from "pg";

const base = new URL(process.env.PASSPORT_TEST_BASE_URL || "http://127.0.0.1:3119");
const database = new URL(process.env.THREADFLO_PASSPORT_TEST_DATABASE_URL || "");
if (base.hostname !== "127.0.0.1" || database.hostname !== "127.0.0.1" || database.pathname !== "/threadflo_passport_test_reviewed_gst")
  throw Error("Use the isolated GST passport test server and database.");

const id = (number: number) => `40000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const headers = { "x-passport-test-token": "passport-local-test-only", "x-passport-test-role": "sales", "Content-Type": "application/json", cookie: "satvaseekr_dev_auth=1" };
const manifest = (ids: string[], auth = headers) => fetch(new URL("/api/share/products", base), {
  method: "POST", headers: auth, body: JSON.stringify({ ids }), redirect: "manual",
});

async function main() {
  const db = new Pool({ connectionString: database.toString() });
  try {
    await db.query("update products set metadata=$1 where id=$2", [{ business_product_code: "KUR-MS-00124", supplier_item_code: "Private supplier value", wholesale_rate: 100, cost: 10 }, id(6)]);
    await db.query("update entity_access set permissions=$1 where user_id=$2 and company_entity_id=$3", [{ view: true, sales_entry: false }, id(1), id(4)]);
    const selected = await manifest([id(6)]);
    assert.equal(selected.status, 200, await selected.clone().text());
    const [row] = (await selected.json()).products;
    assert.equal(row.code, "KUR-MS-00124");
    assert.equal(row.retail, null);
    assert.equal(row.wholesale, null);
    assert.equal(row.canQuote, false);
    assert.doesNotMatch(JSON.stringify(row), /Private supplier value|cost/i);
    assert.ok(row.photos.length);
    const url = new URL(row.photos[0].display, base);
    assert.equal(url.origin, base.origin);
    assert.equal((await fetch(url, { headers, redirect: "manual" })).status, 307);
    assert.ok([401, 403].includes((await fetch(url, { redirect: "manual" })).status));
    const unbound = new URL(`/api/products/${id(6)}/passport/photo/not-an-approved-photo?profile=${id(7)}`, base);
    assert.equal((await fetch(unbound, { headers, redirect: "manual" })).status, 404);
    assert.equal((await manifest([id(6), id(99)])).status, 404);
    assert.equal((await manifest([id(6), id(6)])).status, 400);
    await db.query("update entity_access set permissions=$1 where user_id=$2 and company_entity_id=$3", [{ view: false }, id(1), id(4)]);
    assert.equal((await manifest([id(6)])).status, 403);
    assert.equal((await fetch(url, { headers, redirect: "manual" })).status, 403);
    console.log("PASS real manifest and private photo routes: branch denial, unbound image rejection, exact IDs, canonical code, and price/cost redaction");
  } finally {
    await db.query("update entity_access set permissions=$1 where user_id=$2 and company_entity_id=$3", [{ view: true }, id(1), id(4)]);
    await db.end();
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
