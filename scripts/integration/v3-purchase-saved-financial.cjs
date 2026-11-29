const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { expect } = require("@playwright/test");

// Replay the visual inspections on a previously verified 20-piece local purchase.
async function checkSavedFinancial({ page, context, db, base, get, out, purchase }) {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  assert.match(purchase, /^[0-9a-f-]{36}$/i);
  const history = await get("/api/purchase-invoices/linked-records?purchase=" + purchase);
  assert.equal(history.purchase.id, purchase);
  const snapshot = async () => ({
    stock: (await db.query("select id, barcode, quantity, status, cost_price from inventory_units where metadata->>'purchaseId'=$1 order by id", [purchase])).rows,
    events: (await get("/api/purchase-invoices/linked-records?purchase=" + purchase)).events.map(event => event.id).sort(),
    total: (await db.query("select total from purchase_entries where id=$1", [purchase])).rows[0].total,
  });
  const before = await snapshot();
  const button = (scope, name) => scope.getByRole("button", {name, exact:true});
  const captures = [];
  async function capture(node) {
    await page.evaluate(async () => {
      await document.fonts.ready;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.screenshot({path:path.join(out, node.replace(":", "-") + ".png"), animations:"disabled"});
    captures.push({node, route:new URL(page.url()).pathname});
  }
  const earlier = await db.query(`
    select p.id from purchase_entries p
    join purchase_entries current on current.id=$1 and current.business_group_id=p.business_group_id
      and current.company_entity_id=p.company_entity_id
    join purchase_invoice_receipts i on i.purchase_id=p.id
    where not exists (select 1 from purchase_return_batches r where r.purchase_id=p.id)
      and not exists (select 1 from purchase_amount_adjustments a where a.purchase_id=p.id)
      and jsonb_array_length(i.document->'lines') > 0
    order by (coalesce(i.document->>'sourceUrl', '') <> '' or coalesce(i.document->'h'->>'capture_pages', '[]') not in ('', '[]')) desc,
      p.created_at desc limit 1`, [purchase]);
  assert(earlier.rows[0], "Previous recorded purchase without a linked correction required");
  for (const [id, node] of [[earlier.rows[0].id, "2931:22585"], [purchase, "2947:26863"]]) {
    await page.goto(base + "/r/" + id + "?history=1");
    const record = page.getByRole("dialog", {name:"Purchase record",exact:true});
    await expect(record.getByRole("heading", {name:"Purchase record",exact:true})).toBeVisible();
    await expect(record.getByText("Loading linked records…", {exact:true})).toHaveCount(0);
    const body = await get("/api/purchase-invoices/linked-records?purchase=" + id);
    await expect(record.locator(".purchase-record-line")).toHaveCount(body.purchase.document.lines.length);
    if (id === purchase) {
      const events = body.events.filter(event => ["return","correction"].includes(event.kind));
      assert(events.length > 1);
      for (const event of events) await expect(record.locator(`a[href="${event.href}"]`).first()).toBeVisible();
    } else {
      const returns = record.getByText("Returns and corrections", {exact:false}).first();
      await expect(returns).toBeVisible();
      await returns.click();
      await expect(record.getByText("No linked returns or corrections.")).toBeVisible();
      await returns.click();
    }
    await capture(node);
    await record.getByRole("button", {name:"Purchase invoice View or share",exact:true}).click();
    await expect(page.getByRole("heading", {name:"Purchase invoice",exact:true})).toBeVisible();
    await page.getByRole("button", {name:"Back to purchase details",exact:true}).click();
    await button(record,"Done").click();
    await expect(record).toHaveCount(0);
  }
  await page.goto(base + "/purchase/purchase-returns?purchase=" + purchase + "&mode=correction");
  const first = history.purchase.document.lines[0];
  await page.getByLabel("Correction line", {exact:true}).selectOption("line:" + first.id);
  const old = Number((await page.getByLabel("Original rate", {exact:true}).inputValue()).replace(/[^\d.]/g,""));
  assert(old > 20);
  await page.getByLabel("Corrected rate", {exact:true}).fill(String(old - 20));
  await page.getByLabel("Correction reason", {exact:true}).fill("Supplier price correction");
  await expect(button(page,"Review correction")).toBeEnabled();
  await expect(page.getByText("Amount reduction", {exact:true})).toBeVisible();
  await capture("2931:22677");
  await button(page,"Review correction").click();
  await expect(page.getByRole("heading", {name:"Review correction", exact:true})).toBeVisible();
  await expect(page.getByText("Reduction including tax", {exact:true})).toBeVisible();
  await expect(page.getByText("Inventory unchanged", {exact:true})).toBeVisible();
  await expect(button(page,"Confirm correction")).toBeEnabled();
  await capture("2931:22722");
  await button(page.locator(".tf-primary-action-bar"),"Back").click();
  await expect(page.getByLabel("Corrected rate", {exact:true})).toHaveValue(String(old - 20));

  const correction = history.events.find(event => event.kind === "correction");
  assert(correction);
  await page.goto(base + "/more/purchases/" + purchase + "?event=" + correction.id + "&kind=adjustment");
  await expect(page.locator(".purchase-linked-card")).toContainText("Rate correction");
  await expect(button(page,"Share adjustment")).toBeEnabled();
  await capture("2873:91792");
  await button(page,"Share adjustment").click();
  await expect(page.getByRole("dialog", {name:"Share adjustment",exact:true})).toBeVisible();
  const bytes = await fs.readFile("docs/implementation/evidence/purchase/runtime/purchase-entry-D01.pdf");
  const checked = new Set();
  for (const event of history.events.filter(event => event.kind === "return")) {
    const batch = await get("/api/purchase-invoices/return-batch?id=" + event.id);
    const linked = Boolean(batch.creditNote);
    if (checked.has(linked)) continue;
    await page.goto(base + "/purchase/purchase-returns?purchase=" + purchase + "&event=" + event.id);
    const entry = button(page, linked ? "Supplier credit note Linked" : "Supplier credit note Awaiting");
    await entry.click();
    const sheet = page.getByRole("dialog", {name:"Supplier credit note",exact:true});
    if (linked) {
      const link = sheet.getByRole("link", {name:"View attached supplier document",exact:true});
      const response = await context.request.get(base + await link.getAttribute("href"));
      assert(response.ok());
      assert.deepEqual(await response.body(), bytes);
      await capture("2873:92114");
      await button(sheet,"Done").click();
    } else {
      await sheet.getByLabel("Credit note number", {exact:true}).fill("LOCAL-DOCUMENT-REVIEW");
      await expect(button(sheet,"Link credit note")).toBeEnabled();
      await capture("2873:92016");
      await sheet.locator('input[type="file"]').setInputFiles({name:"local-supplier-document.pdf",mimeType:"application/pdf",buffer:bytes});
      await expect(button(sheet,"Document attached · replace")).toHaveText("local-supplier-document.pdf · attached");
      await capture("2873:92065");
      await button(sheet,"Cancel").click();
    }
    checked.add(linked);
  }
  assert.equal(checked.size, 2, "The saved purchase must include an attached credit and an awaiting return");
  assert.deepEqual(await snapshot(), before);
  await fs.writeFile(path.join(out, "captures.json"), JSON.stringify(captures,null,2));
  console.log("PASS saved financial screens, correction back, original PDF bytes, stable stock, invoice and linked events.");
}
module.exports = { checkSavedFinancial };
