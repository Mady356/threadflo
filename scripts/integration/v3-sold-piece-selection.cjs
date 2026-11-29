const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const expect = assertions.configure({ timeout: 20000 });

async function addTwoSoldPieces(cart, { db, item, branch, location }) {
  const codes = [];
  for (const suffix of ["A", "B"]) {
    const id = randomUUID(),
      barcode = "TF-" + cart.id.slice(0, 8) + "-" + suffix;
    codes.push(barcode);
    await db.query(
      "insert into inventory_units(id,product_id,quantity,company_entity_id,location_id,status,sku,barcode,selling_price,metadata) values($1,$2,1,$3,$4,'in_stock',$5,$6,1050,$7)",
      [
        id,
        item.pid,
        branch,
        location,
        item.code,
        barcode,
        {
          physicalIdentityVersion: 1,
          pieceColour: "Navy",
          pieceSize: "M",
          pieceRevision: 0,
        },
      ],
    );
    cart.document.lines.push({
      ...item,
      id: randomUUID(),
      qty: 1,
      stockId: id,
      stockBarcode: barcode,
      pieceSerialized: true,
      stockRevision: 0,
    });
  }
  return codes;
}
exports.addTwoSoldPieces = addTwoSoldPieces;

exports.verify = async function verify({
  page,
  base,
  db,
  context,
  doc,
  customer,
  branch,
  location,
  item,
  capture,
}) {
  const cart = structuredClone(doc);
  cart.id = cart.document.id = randomUUID();
  Object.assign(cart.document.h, {
    party: customer,
    customer_name: "Aditi Sharma",
    mobile: "9811111234",
    sale_type: "Retail",
  });
  cart.payments = [{ id: randomUUID(), mode: "UPI", amount: 2100 }];
  cart.document.lines = [];
  const codes = await addTwoSoldPieces(cart, { db, item, branch, location });
  const issued = await context.request.post(base + "/api/sales/visits", {
    data: {
      id: cart.id,
      revision: 0,
      eventId: randomUUID(),
      action: "confirm",
      document: cart,
      payload: {},
    },
  });
  const record = await issued.json();
  assert(issued.ok(), record.error || "Issue both exact pieces");
  assert.equal(Number(record.total), 2100);
  assert.deepEqual(
    record.lines.map((line) => line.snapshot.stockBarcode).sort(),
    codes,
  );
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const snapshots = async () =>
    (
      await db.query(
        "select id,quantity,status,barcode from inventory_units where id=any($1::uuid[]) order by barcode",
        [cart.document.lines.map((line) => line.stockId)],
      )
    ).rows;
  const sold = await snapshots();
  await page.goto(base + "/sales/sales-returns?visit=" + cart.id);
  const open = () => button(page, "+ Add to return").click();
  await open();
  const picker = page.getByRole("dialog", {
    name: "Select return pieces",
    exact: true,
  });
  const one = picker.getByRole("button", { name: new RegExp(codes[0]) });
  const two = picker.getByRole("button", { name: new RegExp(codes[1]) });
  await expect(button(picker, "Add selected items")).toBeDisabled();
  await one.click();
  await expect(one).toHaveAttribute("aria-pressed", "true");
  await expect(two).toHaveAttribute("aria-pressed", "false");
  await expect(picker.locator(".tf-review-value")).toContainText(
    "1 pc · ₹1,050",
  );
  await capture("2960:32991");
  const search = picker.getByPlaceholder("Search or scan sold piece");
  await search.fill(codes[1]);
  await expect(one).toHaveCount(0);
  await two.click();
  await expect(picker.locator(".tf-review-value")).toContainText(
    "2 pcs · ₹2,100",
  );
  await button(picker, "Cancel").click();
  await open();
  await expect(button(picker, "Add selected items")).toBeDisabled();
  await one.click();
  await button(picker, "Add selected items").click();
  const entry = page.locator(".tf-minimal-return-selected");
  await expect(entry).toContainText(codes[0]);
  await expect(entry).not.toContainText(codes[1]);
  await button(page, "Saleable").click();
  await page.getByRole("button", { name: /Settlement Refund/ }).click();
  await page
    .getByRole("dialog", { name: "How should we settle this?", exact: true })
    .getByRole("button", { name: /^Refund Pay now or record for later$/ })
    .click();
  await button(page, "Review return").click();
  const review = page.getByRole("dialog", {
    name: "Review return",
    exact: true,
  });
  await expect(review).toContainText("₹1,050");
  assert.deepEqual(await snapshots(), sold);
  await button(review, "Confirm return").click();
  await expect(page).toHaveURL(
    new RegExp("visit=" + cart.id + "&context=return"),
  );
  const source = (
    await db.query(
      "select event_id,reference,amount,snapshot from sales_return_documents where visit_id=$1",
      [cart.id],
    )
  ).rows;
  assert.equal(source.length, 1);
  assert.equal(Number(source[0].amount), 1050);
  assert.equal(source[0].snapshot.lines[0].lineId, cart.document.lines[0].id);
  assert.equal(source[0].snapshot.lines.length, 1);
  const payable = (
    await db.query(
      "select amount from sales_refund_payables where visit_id=$1",
      [cart.id],
    )
  ).rows;
  assert.equal(payable.length, 1);
  assert.equal(Number(payable[0].amount), 1050);
  async function openReturn(event) {
    await page.locator(`[data-return-event="${event}"] a`).click();
    await expect(
      page.getByRole("heading", { name: "Sales return", exact: true }),
    ).toBeVisible();
    const card = page.locator(".sales-return-document article");
    await expect(card).toContainText("Aditi Sharma");
    return card;
  }
  const returnId = source[0].event_id;
  const card = await openReturn(returnId);
  await expect(card).toContainText(codes[0]);
  await expect(card).not.toContainText(codes[1]);
  await expect(card).toContainText("Saleable");
  await expect(card).toContainText("Refund due₹1,050");
  await capture("2959:30093");
  await button(page, "Share return").click();
  const sheet = page.getByRole("dialog", { name: "Share return", exact: true });
  await expect(button(sheet, "Download PDF")).toBeEnabled();
  const download = page.waitForEvent("download");
  await button(sheet, "Download PDF").click();
  const downloaded = await download;
  assert(downloaded.suggestedFilename().endsWith(".pdf"));
  const bytes = await require("node:fs/promises").readFile(
    await downloaded.path(),
  );
  const pdf = await require("pdf-lib").PDFDocument.load(bytes);
  assert.equal(pdf.getTitle(), "Sales return " + source[0].reference);
  assert(pdf.getPageCount() >= 1);
  await button(sheet, "Close").click();
  await button(page, "Done").click();
  const refunds = await (
    await context.request.get(base + "/api/sales/refunds?visit=" + cart.id)
  ).json();
  const original = refunds.payables.find((row) => row.id === returnId);
  const payment = await context.request.post(base + "/api/sales/refunds", {
    data: {
      version: 1,
      visit: cart.id,
      payable: returnId,
      operation: randomUUID(),
      revision: original.revision,
      date: original.accounting_date,
      payments: [{ method: "UPI", amount: 1050, reference: "UPI-RF-1125" }],
    },
  });
  assert(payment.ok(), JSON.stringify(await payment.json()));
  await page.reload();
  await openReturn(returnId);
  await expect(card).toContainText("Refund paid · UPI₹1,050");
  await expect(card).toContainText("UPI-RF-1125");
  await expect(card).not.toContainText("Refund due");
  await capture("2959:30195");
  await button(page, "Done").click();
  await page.goto(base + "/sales/sales-returns?visit=" + cart.id);
  await open();
  await expect(one).toHaveCount(0);
  await two.click();
  await button(picker, "Add selected items").click();
  await button(page, "Not saleable").click();
  await page.getByRole("button", { name: /Settlement Refund/ }).click();
  await page
    .getByRole("dialog", { name: "How should we settle this?", exact: true })
    .getByRole("button", { name: /^Refund Pay now or record for later$/ })
    .click();
  await button(page, "Review return").click();
  await button(review, "Confirm return").click();
  await expect(page).toHaveURL(
    new RegExp("visit=" + cart.id + "&context=return"),
  );
  const held = (
    await db.query(
      "select event_id,snapshot from sales_return_documents where visit_id=$1 and event_id<>$2",
      [cart.id, returnId],
    )
  ).rows;
  assert.equal(held.length, 1);
  assert.equal(held[0].snapshot.lines[0].disposition, "Hold for check");
  await openReturn(held[0].event_id);
  await expect(card).toContainText(codes[1]);
  await expect(card).toContainText("Not saleable");
  await expect(card).toContainText("QC hold");
  await expect(card).toContainText("Refund due₹1,050");
  await expect(card).not.toContainText("UPI-RF-1125");
  await capture("2959:30144");
  const wrong = await context.request.get(
    base + `/api/sales/visits/${doc.id}/returns/${returnId}?format=pdf`,
  );
  assert.equal(wrong.status(), 404);
  const heldId = held[0].event_id;
  const receiptOperations = [];
  const heldStock = await snapshots();
  for (const amount of [400,650]) {
    const current = await (await context.request.get(base + "/api/sales/refunds?visit=" + cart.id)).json();
    const due = current.payables.find(p => p.id === heldId);
    const operation = randomUUID();
    const paid = await context.request.post(base + "/api/sales/refunds",{data:{
      version:1,visit:cart.id,payable:heldId,operation,revision:due.revision,date:due.accounting_date,
      payments:[{method:"UPI",amount,reference:"PART-" + amount}]
    }});
    assert(paid.ok(),JSON.stringify(await paid.json()));
    receiptOperations.push(operation);
  }
  for (const [index,remaining] of [650,0].entries()) {
    const res = await context.request.get(base + "/api/sales/visits/" + cart.id + "/returns/" + heldId + "?refund=" + receiptOperations[index]);
    assert(res.ok());
    const paper = await res.json();
    assert.deepEqual(paper.rows.find(([label]) => label === "Remaining refund due"),["Remaining refund due","₹"+remaining]);
    assert(paper.notes.includes("Reference PART-" + [400,650][index]));
  }
  const otherReturn = await context.request.get(base + "/api/sales/visits/" + cart.id + "/returns/" + returnId + "?refund=" + receiptOperations[0]);
  assert.equal(otherReturn.status(),404);
  assert.deepEqual(await snapshots(),heldStock);
  console.log("PASS two separate payout receipts retained their original ₹650 and ₹0 balances, independent of later payments and physical stock.");
  console.log(
    "PASS immutable return, QC-held second barcode, later UPI settlement, linked PDF and cross-invoice rejection.",
  );
  console.log(
    "PASS exact sold-piece IDs, cancel, search, two-piece selection and single-piece return with one ₹1,050 refund payable.",
  );
};
