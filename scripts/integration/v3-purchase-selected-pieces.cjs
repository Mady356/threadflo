const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 30000 });

async function verifySelectedReturn({ base, page, context, capture, db, purchase, location, showroom, group }) {
  const source = "/api/purchase-invoices/reversal?id=" + purchase;
  const get = async suffix => {
    const response = await context.request.get(base + source + suffix);
    assert(response.ok(), "Read source purchase: " + response.status());
    return response.json();
  };
  const before = await get("&view=pieces");
  assert.equal(before.total, 30);
  assert.equal(new Set(before.pieces.map(piece => piece.id)).size, 30);
  assert.deepEqual((await get("&view=pieces&offset=21")).pieces, before.pieces.slice(21));
  const main = before.pieces.filter(piece => piece.locationId === location);
  const second = before.pieces.filter(piece => piece.locationId === showroom);
  // Leave the first Main Godown piece untouched even though it is eligible.
  const [a, b] = main.slice(1, 3), c = second[0];
  assert(a && b && c);
  const sourceReceipt = async () => (await db.query("select document from purchase_invoice_receipts where purchase_id=$1 and business_id=$2",[purchase, group])).rows[0].document;
  // The posting response can precede the gallery upload completing on the saved receipt.
  await expect.poll(async () => (await sourceReceipt()).lines[0].visualUploadStatus).toBe("stored");
  const original = await sourceReceipt();
  await page.goto(base + "/purchase/purchase-returns?purchase=" + purchase + "&mode=return");
  const button = (scope, name) => scope.getByRole("button", {name, exact:true});
  await capture("2873:92218", button(page,"+ Add items"));
  await button(page, "+ Add items").click();
  await button(page, "Select pieces").click();
  const picker = page.getByRole("dialog", {name:"Select pieces",exact:true});
  await expect(picker.getByText("30 pieces available")).toBeVisible();
  const choice = piece => picker.getByRole("button").filter({has: page.getByText(piece.barcode, {exact:true})});
  const search = picker.getByRole("textbox", {name:"Search barcode or item code"});
  async function select(piece) {
    await choice(piece).click();
    await expect(choice(piece)).toHaveAttribute("aria-pressed","true");
    await picker.locator(".production-task-content").evaluate(el => el.scrollTo(0, 0));
  }
  async function checkComposer(count, state, reviewState, noteState) {
    await button(picker, "Use " + count + (count === 1 ? " piece" : " pieces")).click();
    const edit = button(page,"Edit selected pieces");
    await expect(edit).toBeVisible();
    await expect(page.locator(".purchase-return-review-total")).toContainText("₹" + (count * 525).toLocaleString("en-IN"));
    await capture(state, edit);
    const addNote = button(page,"+ Add note");
    await addNote.click();
    const note = page.getByRole("dialog",{name:"Item note",exact:true});
    await note.getByLabel("Return item note").fill("Packaging torn");
    await button(note,"Save note").click();
    await expect(page.locator(".purchase-return-saved-note")).toHaveText("Packaging torn");
    await capture(noteState, button(page,"Edit note"));
    await button(page,"Edit note").click();
    await note.getByLabel("Return item note").fill("");
    await button(note,"Save note").click();
    await button(page,"Review return").click();
    await expect(page.locator(".purchase-return-review-total")).toContainText("₹" + (count * 525).toLocaleString("en-IN"));
    await capture(reviewState,button(page,"Confirm return"));
    await button(page,"Back to return").click();
    await edit.click();
    await expect(picker.getByText("30 pieces available")).toBeVisible();
  }
  await capture("2878:29122", button(picker,"Select pieces"));
  await expect(button(picker,"Select pieces")).toBeDisabled();
  await search.fill(a.barcode);
  await expect(picker.getByText("1 piece available")).toBeVisible();
  await select(a);
  await search.fill("");
  await expect(picker.getByText("30 pieces available")).toBeVisible();
  await capture("2878:29163",button(picker,"Use 1 piece"));
  await checkComposer(1,"2878:29204","2878:29218","2879:19736");
  await select(b);
  await capture("2873:92290",button(picker,"Use 2 pieces"));
  await checkComposer(2,"2931:22799","2873:92331","2873:92262");
  await choice(b).click();
  await select(c);
  await capture("2873:92803",button(picker,"Use 2 pieces"));
  await checkComposer(2,"2873:92789","2873:92844","2873:92276");
  await select(b);
  await capture("2873:92519",button(picker,"Use 3 pieces"));
  await button(picker,"Use 3 pieces").click();
  await expect(picker).toHaveCount(0);
  await page.reload();
  await expect(button(page,"Edit selected pieces")).toBeVisible();
  await button(page,"Edit selected pieces").click();
  await expect(picker.getByText("30 pieces available")).toBeVisible();
  for (const piece of [a,b,c]) await expect(choice(piece)).toHaveAttribute("aria-pressed","true");
  await choice(a).click();
  await button(picker,"Cancel").click();
  await button(page,"Review return").click();
  const endpoint=base+"/api/purchase-invoices/return-batch";
  let originalRequest;
  let rejected;
  await page.route(endpoint, async route => {
    if (route.request().method()!=="POST") return route.continue();
    originalRequest=route.request().postDataJSON();
    const wrong=structuredClone(originalRequest);
    wrong.id=randomUUID();
    // The first location is valid and the second is stale. The batch must roll back both.
    wrong.lines.at(-1).unitIds[0]=randomUUID();
    const attempt=await context.request.post(endpoint,{data:wrong});
    rejected=attempt.status();
    await route.continue();
  });
  const posted=page.waitForResponse(res => res.url()===endpoint && res.request().method()==="POST");
  await button(page,"Confirm return").click();
  const result=await posted;
  assert(result.ok(), "Commit selected return: "+result.status()+" "+(result.ok()?"":await result.text()));
  assert.equal(rejected,409,"A stale selected unit must reject the entire batch");
  const receipt=await result.json();
  assert.equal(originalRequest.lines.length,2);
  await expect(page.getByRole("heading",{name:"Purchase return recorded",exact:true})).toBeVisible();
  const replay=await context.request.post(endpoint,{data:originalRequest});
  assert(replay.ok());
  assert.deepEqual((await replay.json()).returns,receipt.returns);
  const stock=await db.query("select id,status from inventory_units where metadata->>'purchaseId'=$1 order by id",[purchase]);
  const ids=[a.id,b.id,c.id].sort();
  assert.deepEqual(stock.rows.filter(row=>row.status==="returned").map(row=>row.id),ids);
  assert.equal(stock.rows.filter(row=>row.status==="in_stock").length,27);
  const saved=await db.query("select quantity,total_amount,metadata from purchase_returns where purchase_entry_id=$1 and status='posted'",[purchase]);
  assert.equal(saved.rowCount,2);
  assert.deepEqual(saved.rows.flatMap(row=>row.metadata.unitIds).sort(),ids);
  assert.equal(saved.rows.reduce((sum,row)=>sum+Number(row.total_amount),0),1575);
  assert.deepEqual(await sourceReceipt(),original);
  assert.equal((await get("&view=pieces")).total,27);
  console.log("PASS five authenticated exact-piece selections, barcode search, original location and saved draft restoration, cancel, atomic stale-selection rollback, ₹1,575 credit, unchanged original invoice and idempotent replay.");
}
module.exports = { verifySelectedReturn };
