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
  async function issuePair() {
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
    return { cart, codes };
  }
  const {cart, codes} = await issuePair();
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
  const open = () => page.goto(base + "/sales/sales-returns?visit=" + cart.id);
  await open();
  const picker = page.locator("dialog.sold-piece-picker");
  await expect(picker).toHaveAccessibleName("Return goods");
  const one = picker.getByRole("button", { name: new RegExp(codes[0]) });
  const two = picker.getByRole("button", { name: new RegExp(codes[1]) });
  await expect(button(picker, "Add selected items")).toBeDisabled();
  await expect(one).toHaveAttribute("aria-pressed", "false");
  await expect(two).toHaveAttribute("aria-pressed", "false");
  await capture("2959:29539");
  await one.click();
  await expect(one).toHaveAttribute("aria-pressed", "true");
  await expect(two).toHaveAttribute("aria-pressed", "false");
  await expect(picker.locator(".tf-review-value")).toContainText(
    "1 pc · ₹1,050",
  );
  await expect(picker).toHaveAccessibleName("Select return pieces");
  await capture("2960:32991");
  const search = picker.getByPlaceholder("Search or scan sold piece");
  await search.fill(codes[1]);
  await expect(one).toHaveCount(0);
  await two.click();
  await expect(picker.locator(".tf-review-value")).toContainText(
    "2 pcs · ₹2,100",
  );
  await button(picker, "Cancel").click();
  await expect(page).toHaveURL(new RegExp("visit=" + cart.id + "&context=return"));
  assert.deepEqual(await snapshots(), sold);
  await open();
  await expect(button(picker, "Add selected items")).toBeDisabled();
  await one.click();
  await button(picker, "Add selected items").click();
  const entry = page.getByRole("dialog", {name: "Return goods", exact: true});
  const settlement = page.getByRole("dialog", {name: "Settlement", exact: true});
  const review = page.getByRole("dialog", {name: "Confirm return", exact: true});
  const paymentForm = page.getByRole("dialog", {name: "Refund payment", exact: true});
  const changeSettlement = () => entry.getByRole("button", {name: /^Settlement/}).click();
  await expect(entry).toContainText(codes[0]);
  await expect(entry).not.toContainText(codes[1]);
  await expect(button(entry, "Confirm return")).toBeDisabled();
  await capture("2959:29590");
  await button(entry, "Good to sell").click();
  await expect(button(entry, "Good to sell")).toHaveAttribute("aria-pressed", "true");
  await expect(entry).toContainText("Main Godown");
  await capture("2959:29641");
  await changeSettlement();
  await expect(settlement.getByRole("button", {name: /^Refund later/})).toHaveAttribute("aria-pressed", "true");
  await capture("2959:29768");
  await settlement.getByRole("button", {name: /^Refund now/}).click();
  await button(settlement, "Cancel").click();
  await expect(entry.getByRole("button", {name: /^Settlement/})).toContainText("Refund later");
  await changeSettlement();
  await settlement.getByRole("button", {name: /^Refund now/}).click();
  await button(settlement, "Use settlement").click();
  await paymentForm.getByRole("button", {name:/^UPI /}).click();
  await paymentForm.getByLabel("UPI reference").fill("UPI-RF-1125");
  await capture("2959:29815");
  await button(paymentForm, "Use payment").click();
  await expect(entry.getByLabel("UPI reference")).toHaveValue("UPI-RF-1125");
  await capture("2959:29866");
  await button(entry, "Confirm return").click();
  await expect(review).toContainText("Refund paid · UPI₹1,050");
  await capture("2959:30040");
  await button(review, "Back to return").click();
  await changeSettlement();
  await settlement.getByRole("button", {name: /^Store credit/}).click();
  await button(settlement, "Use settlement").click();
  await expect(entry).toContainText("Aditi Sharma");
  await capture("2959:30726");
  await button(entry, "Confirm return").click();
  await expect(review).toContainText("Store credit for Aditi Sharma₹1,050");
  await capture("2959:30788");
  await button(review, "Back to return").click();
  await changeSettlement();
  await settlement.getByRole("button", {name: /^Refund later/}).click();
  await button(settlement, "Use settlement").click();
  await button(entry, "Confirm return").click();
  await expect(review).toContainText("Refund due₹1,050");
  await capture("2959:29931");
  assert.deepEqual(await snapshots(), sold);
  await button(review, "Confirm return").click();
  await expect(page).toHaveURL(new RegExp("/sales/return-documents/" + cart.id + "/"));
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
  await expect(page).toHaveURL(base + "/sales/return-documents/" + cart.id + "/" + returnId);
  const card = page.locator(".sales-return-document article");
  await expect(card).toContainText(codes[0]);
  await expect(card).not.toContainText(codes[1]);
  await expect(card).toContainText("Good to sell");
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
  await open();
  await expect(one).toHaveCount(0);
  await two.click();
  await button(picker, "Add selected items").click();
  await button(entry, "Not fit to sell").click();
  await expect(entry).toContainText("Kept aside");
  await capture("2959:29703");
  await button(entry, "Confirm return").click();
  await expect(review).toContainText("Kept aside");
  await expect(review).toContainText("Refund due₹1,050");
  await capture("2959:29984");
  await button(review, "Confirm return").click();
  await expect(page).toHaveURL(new RegExp("/sales/return-documents/" + cart.id + "/"));
  const held = (
    await db.query(
      "select event_id,snapshot from sales_return_documents where visit_id=$1 and event_id<>$2",
      [cart.id, returnId],
    )
  ).rows;
  assert.equal(held.length, 1);
  assert.equal(held[0].snapshot.lines[0].disposition, "Hold for check");
  await expect(page).toHaveURL(base + "/sales/return-documents/" + cart.id + "/" + held[0].event_id);
  await expect(card).toContainText(codes[1]);
  await expect(card).toContainText("Not fit to sell");
  await expect(card).toContainText("Kept aside");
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
  // Use another genuinely issued pair to exercise the immediate-refund and credit
  // confirmations without consuming either unit twice.
  const next = await issuePair();
  for (const [index, outcome] of ["Refund", "Store credit"].entries()) {
    const barcode = next.codes[index];
    await page.goto(base + "/sales/sales-returns?visit=" + next.cart.id);
    await picker.getByRole("button", {name: new RegExp(barcode)}).click();
    await button(picker, "Add selected items").click();
    await button(entry, "Good to sell").click();
    await changeSettlement();
    await settlement.getByRole("button", {name: outcome === "Refund" ? /^Refund now/ : /^Store credit/}).click();
    await button(settlement, "Use settlement").click();
    if (outcome === "Refund") {
      await paymentForm.getByRole("button", {name: /^UPI /}).click();
      await paymentForm.getByLabel("UPI reference").fill("LOCAL-UPI-RETURN");
      await button(paymentForm, "Use payment").click();
    }
    await button(entry, "Confirm return").click();
    const documents = () => db.query("select event_id,amount,outcome,snapshot from sales_return_documents where visit_id=$1 order by created_at,event_id", [next.cart.id]);
    assert.equal((await documents()).rowCount,index);
    await button(review, outcome === "Refund" ? "Confirm return" : "Confirm return + credit").click();
    await expect(page).toHaveURL(new RegExp("/sales/return-documents/" + next.cart.id + "/"));
    const verified = await documents();
    assert.equal(verified.rowCount,index+1);
    const original = verified.rows.find(row => row.snapshot.lines.length === 1 && row.snapshot.lines[0].lineId === next.cart.document.lines[index].id);
    assert(original); assert.equal(Number(original.amount),1050); assert.equal(original.outcome,outcome);
    await expect(page).toHaveURL(base + "/sales/return-documents/" + next.cart.id + "/" + original.event_id);
    const paper = page.locator(".sales-return-document article");
    await expect(paper).toContainText(barcode);
    if (outcome === "Refund") {
      await expect(paper).toContainText("Refund paid · UPI₹1,050");
      await expect(paper).toContainText("LOCAL-UPI-RETURN");
      await expect(paper).not.toContainText("Refund due");
    } else {
      const credits = await db.query("select reference,amount from sales_store_credit_documents where visit_id=$1 and customer_id=$2 and event_id=$3", [next.cart.id,customer,original.event_id]);
      assert.equal(credits.rowCount,1);assert.equal(Number(credits.rows[0].amount),1050);
      await expect(paper).toContainText("Credit issued · " + credits.rows[0].reference + "₹1,050");
      await expect(paper).toContainText("No cash refund");
      await capture("2959:30841");
      await button(page, "Done").click();
      const accountLink = page.locator("a.tf-store-credit-return-link").filter({hasText:credits.rows[0].reference});
      await expect(accountLink).toHaveAttribute("href",new RegExp("customer=" + customer));
      await accountLink.click();
      await expect(page).toHaveURL(new RegExp("/sales/customer-account"));
      await expect(page.getByText(credits.rows[0].reference, {exact:false}).first()).toBeVisible();
    }
  }
  console.log("PASS separate signed-in immediate UPI refund and customer credit confirmations, each linked to its own original sold piece.");
  console.log("PASS two separate payout receipts retained their original ₹650 and ₹0 balances, independent of later payments and physical stock.");
  console.log(
    "PASS immutable return, QC-held second barcode, later UPI settlement, linked PDF and cross-invoice rejection.",
  );
  console.log(
    "PASS exact sold-piece IDs, cancel, search, two-piece selection and single-piece return with one ₹1,050 refund payable.",
  );
};
