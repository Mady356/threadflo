const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { expect: assertions } = require("@playwright/test");
const { readyService } = require("./v3-garment-custody.cjs");
const { addTwoSoldPieces } = require("./v3-sold-piece-selection.cjs");
const expect = assertions.configure({ timeout: 20000 });

exports.verify = async function (args) {
  const { page, base, context, db, capture } = args;
  const { cart, customer, tax } = await readyService(
    args,
    500,
    "Alteration service",
  );
  const codes = await addTwoSoldPieces(cart, args);
  cart.document.lines = [
    ...cart.document.lines.filter((l) => !l.serviceOnly),
    ...cart.document.lines.filter((l) => l.serviceOnly),
  ];
  cart.payments[0].amount = 2600;
  const response = await context.request.post(base + "/api/sales/visits", {
    data: {
      id: cart.id,
      revision: 0,
      eventId: randomUUID(),
      action: "confirm",
      document: cart,
      payload: {},
    },
  });
  const record = await response.json();
  assert(response.ok(), record.error || String(response.status()));
  assert.equal(Number(record.total), 2600);
  assert.equal(Number(record.paid), 2600);
  assert.equal(record.lines.length, 3);
  const service = record.lines.find((l) => l.snapshot.serviceOnly);
  assert.equal(Number(service.total), 500);
  assert.equal(Number(service.handed), 0);
  async function openOriginal() {
    await page.goto(base + "/more/customers/" + customer);
    await page.getByRole("link", { name: /Transactions/ }).click();
    const invoice = page
      .locator(".tf-directory-list")
      .first() // The closed "All account entries" list below repeats the invoice.
      .locator("a")
      .filter({ hasText: "Sales invoice" });
    await expect(invoice).toHaveCount(1);
    assert.equal(
      new URL(await invoice.getAttribute("href"), base).searchParams.get(
        "visit",
      ),
      cart.id,
    );
    await invoice.click();
    await expect(page).toHaveURL(new RegExp("visit=" + cart.id));
    await expect(
      page.getByText("₹2,600", { exact: true }).first(),
    ).toBeVisible();
  }
  await openOriginal();
  await capture("2967:38849");
  const accountRecord = page.getByRole("dialog", {
    name: "Invoice record",
    exact: true,
  });
  await expect(
    accountRecord.getByRole("heading", { name: "Items" }),
  ).toBeVisible();
  await expect(
    accountRecord.getByRole("link", { name: /Correct amount/ }),
  ).toBeVisible();
  if (process.env.V3_MORE_SERVICE_CORRECTION === "1") {
    await verifyServiceCorrection(args, cart, service, customer, tax);
    return;
  }
  await accountRecord.getByRole("button", { name: /View invoice/ }).click();
  const originalPaper = page.locator('[data-figma-node="2967:39216"] article');
  await expect(originalPaper).toContainText("Received · UPI₹2,600");
  await expect(originalPaper).toContainText("Alteration service");
  await expect(originalPaper).toContainText("Outstanding₹0");
  await page.locator('[data-figma-node="2967:39216"] .tf-back img').evaluate(img => img.decode());
  await capture("2967:39216");
  await page
    .getByRole("button", { name: "Share invoice", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: /Save invoice PDF/ }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await accountRecord.getByRole("link", { name: /Return goods/ }).click();
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const picker = page.getByRole("dialog", {
    name: "Return goods",
    exact: true,
  });
  await expect(
    picker.getByRole("button", { name: /Alteration service/ }),
  ).toHaveCount(0);
  await picker.getByRole("button", { name: new RegExp(codes[0]) }).click();
  await capture("2967:39261");
  await button(picker, "Add selected piece").click();
  await page.getByRole("button", { name: /^Good to sell Restock/ }).click();
  await page.getByLabel("Reason", { exact: true }).fill("Size did not suit");
  await page.getByRole("button", { name: /Settlement Refund later/ }).click();
  await page
    .getByRole("button", { name: "Refund later · UPI", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: /Settlement Refund later · UPI/ }),
  ).toBeVisible();
  await capture("2967:39302");
  await button(page, "Review return").click();
  const review = page.getByRole("dialog", {
    name: "Review return",
    exact: true,
  });
  await expect(review).toContainText("₹1,050");
  await capture("2967:39374");
  await button(review, "Confirm return").click();
  await expect(
    page.getByRole("heading", { name: "Sales return", exact: true }),
  ).toBeVisible();
  const result = (
    await db.query(
      "select event_id,reference,amount,snapshot from sales_return_documents where visit_id=$1",
      [cart.id],
    )
  ).rows;
  assert.equal(result.length, 1);
  assert.equal(result[0].snapshot.lines.length, 1);
  assert.equal(result[0].snapshot.reason, "Size did not suit");
  assert.equal(
    result[0].snapshot.lines[0].lineId,
    cart.document.lines.find((l) => l.stockBarcode === codes[0]).id,
  );
  assert.equal(Number(result[0].amount), 1050);
  assert.equal(
    new URL(page.url()).pathname,
    "/sales/return-documents/" + cart.id + "/" + result[0].event_id,
  );
  const paper = page.locator(".sales-return-document article");
  await expect(paper).toContainText("Meera Shah");
  await expect(paper).toContainText("Refund due₹1,050");
  await capture("2967:39421");
  const lines = (
    await db.query(
      "select id,returned from sales_visit_lines where visit_id=$1",
      [cart.id],
    )
  ).rows;
  assert.equal(Number(lines.find((l) => l.id === service.id).returned), 0);
  await button(page, "Done").click();
  const linked = page.locator(
    '[data-return-event="' + result[0].event_id + '"]',
  );
  await expect(linked).toContainText("refund due");
  await capture("2967:38930");
  const invoiceRecordUrl = page.url();
  const accountUrl = base + "/more/customers/" + customer + "/account?" + new URLSearchParams({entity: args.branch});
  await page.goto(accountUrl);
  const beforeRefund = page.getByRole("dialog", { name: "Customer account", exact: true });
  await expect(beforeRefund).toContainText("Refund payable₹1,050");
  const sourceInvoice = beforeRefund.getByRole("link", {name:/Sales invoice/});
  assert.equal(new URL(await sourceInvoice.getAttribute("href"), base).searchParams.get("visit"), cart.id);
  const sourceReturn = beforeRefund.getByRole("link", {name:/Sales return/});
  assert.equal(new URL(await sourceReturn.getAttribute("href"), base).pathname, "/sales/return-documents/" + cart.id + "/" + result[0].event_id);
  await expect(beforeRefund.getByRole("link", {name:"All", exact:true})).toHaveAttribute("href", /view=history/);
  // This account also opens directly from More, before any Sales stylesheet loads.
  const heading = beforeRefund.getByRole("heading", { name: "Balances", exact: true });
  const header = await beforeRefund.locator(".tf-task-header").boundingBox();
  const bounds = await heading.boundingBox();
  assert.equal(bounds.y - (header.y + header.height), 12);
  await expect(heading).toHaveCSS("font-weight", "600");
  await expect(sourceInvoice.locator("strong")).toHaveCSS("font-weight", "500");
  await capture("2965:34571");
  if (args.customerHistory) {
    await page.goto(base + "/more/customers/" + customer);
    const accountLink = page.getByRole("link",{name:/Customer account.*1,050 refund payable/});
    await expect(accountLink).toBeVisible();
    await expect(accountLink).toContainText(result[0].reference);
    await capture("2965:34560");
    const transactions = page.getByRole("link",{name:/Transactions.*Invoice.*Return/});
    await transactions.click();
    const directory = page.locator(".tf-directory-list").first();
    await expect(directory.getByRole("link",{name:/Sales invoice/})).toBeVisible();
    await expect(directory.getByRole("link",{name:/return/i}).first()).toBeVisible();
    await expect(directory.getByRole("link",{name:/Sales return/})).toContainText(result[0].reference);
    await capture("2965:35510");
    await page.getByText("All account entries",{exact:true}).click();
    await expect(page.getByRole("link",{name:/UPI received/})).toBeVisible();
    await page.goto(base + "/more/customers/" + customer);
    await page.getByRole("button",{name:"Edit",exact:true}).click();
    const editor = page.getByRole("dialog",{name:"Edit customer"});
    await editor.getByLabel("Contact note (optional)").fill("Call before dispatch");
    await editor.getByRole("button",{name:"Save changes"}).click();
    await expect(page.getByRole("link",{name:/Refund payable.*1,050/})).toBeVisible();
    await expect(page.getByText("Call before dispatch",{exact:true})).toBeVisible();
    await capture("2965:35632");
    await page.getByRole("link",{name:/Refund payable.*1,050/}).click();
    await expect(beforeRefund).toContainText("Refund payable₹1,050");
    console.log("PASS original customer, linked sale and return history, saved contact note and unchanged ₹1,050 refund payable.");
    return;
  }
  await page.goto(invoiceRecordUrl);
  await linked.click();
  const summary = page.getByRole("dialog", {
    name: "Return record",
    exact: true,
  });
  await expect(summary).toContainText("Refund remaining₹1,050");
  await expect(summary).toContainText("RestockedMain Godown");
  await capture("2967:39460");
  await button(summary, "Record refund").click();
  await expect(page).toHaveURL(new RegExp("payable=" + result[0].event_id));
  const refunds = await (
    await context.request.get(base + "/api/sales/refunds?visit=" + cart.id)
  ).json();
  const original = refunds.payables.find(
    (row) => row.id === result[0].event_id,
  );
  assert.equal(original.planned_method, "UPI");
  assert.equal(original.paid, 0);
  const form = page.getByRole("dialog", { name: "Record refund", exact: true });
  await expect(form)
    .toBeVisible()
    .catch(async (e) => {
      throw Error(
        e.message +
          "\nRefund route " +
          page.url() +
          "\n" +
          (await page.locator("body").innerText()).slice(-1400),
      );
    });
  const method = form.getByRole("button", { name: "Method UPI", exact: true });
  await method.click();
  await page
    .getByRole("dialog", { name: "Refund method", exact: true })
    .getByRole("button", { name: "UPI", exact: true })
    .click();
  await expect(form.getByLabel("Amount paid", { exact: true })).toHaveValue(
    "₹1,050",
  );
  await capture("2967:39517");
  await form
    .getByRole("button", { name: "Review refund", exact: true })
    .click();
  const refundReview = page.getByRole("dialog", {
    name: "Review refund",
    exact: true,
  });
  await expect(refundReview).toContainText("Refund due after₹0");
  await capture("2967:39557");
  const beforeConfirm = await (
    await context.request.get(base + "/api/sales/refunds?visit=" + cart.id)
  ).json();
  assert.equal(
    beforeConfirm.payments.filter((row) => row.payable === original.id).length,
    0,
  );
  await refundReview
    .getByRole("button", { name: "Confirm refund", exact: true })
    .click();
  const refundPaper = page.locator(".sales-return-document article");
  await expect(refundPaper).toContainText("Refund paid · UPI₹1,050");
  await expect(refundPaper).toContainText("Remaining refund due₹0");
  await capture("2967:39590");
  const operation = new URL(page.url()).searchParams.get("refund");
  assert(operation);
  const endpoint =
    base + "/api/sales/visits/" + cart.id + "/returns/" + original.id;
  const pdf = await context.request.get(
    endpoint + "?refund=" + operation + "&format=pdf",
  );
  assert(pdf.ok());
  assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
  assert.equal(
    (await context.request.get(endpoint + "?refund=" + randomUUID())).status(),
    404,
  );
  await page
    .getByRole("button", { name: "Share receipt", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Download PDF", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await openOriginal();
  await expect(linked).toContainText("refund paid");
  await capture("2967:39028");
  const settled = await (
    await context.request.get(base + "/api/sales/refunds?visit=" + cart.id)
  ).json();
  assert.equal(
    settled.payables.find((row) => row.id === original.id).remaining,
    0,
  );
  assert.equal(
    settled.payments.filter((row) => row.payable === original.id).length,
    1,
  );
  const query = new URLSearchParams({
    entity: args.branch,
    party: customer,
    kind: "customer",
    offset: "0",
  });
  const ledger = await (
    await context.request.get(base + "/api/workspace/party-account?" + query)
  ).json();
  assert.equal(ledger.summary.refundDue, 0);
  assert.equal(ledger.summary.refundRecorded, 1050);
  assert.equal(ledger.summary.returnCredit, 1050);
  await page
    .getByRole("dialog", { name: "Invoice record", exact: true })
    .getByRole("button", { name: "Back", exact: true })
    .click();
  const account = page.getByRole("dialog", {
    name: "Customer account",
    exact: true,
  });
  await expect(account).toContainText("Meera Shah · CUS-204");
  await expect(account).toContainText("Refund due₹0");
  await expect(account).toContainText("Return credit₹1,050");
  await expect(account).toContainText("Refund recorded₹1,050 · UPI");
  const originalReturn = account.getByRole("link", { name: /Settled return/ });
  const originalInvoice = account.getByRole("link", {
    name: /Invoice · paid/,
  });
  await expect(originalReturn).toContainText("₹1,050");
  assert.equal(
    new URL(await originalReturn.getAttribute("href"), base).pathname,
    "/sales/return-documents/" + cart.id + "/" + original.id,
  );
  await expect(originalInvoice).toContainText("₹2,600");
  assert.equal(
    new URL(await originalInvoice.getAttribute("href"), base).searchParams.get(
      "visit",
    ),
    cart.id,
  );
  await capture("2967:39626");
  await originalReturn.click();
  await expect(page.locator(".sales-return-document article")).toContainText(
    "Meera Shah",
  );
  await page.goBack();
  await account.getByRole("link", { name: "Full account history" }).click();
  await expect(page.locator(".tf-customer-account-scroll")).toContainText(
    "No outstanding invoices",
  );
  console.log(
    "PASS More source for two sold kurtas and separate ₹500 alteration, one ₹1,050 original return and unchanged service.",
  );
};

async function verifyServiceCorrection(
  { page, base, context, capture, branch, db, group },
  cart,
  service,
  customer,
  tax,
) {
  // A later version on this dedicated fixture product must never change an issued credit.
  await db.query("select append_item_tax_profile($1,$2,$3,$4)", [
    group,
    service.snapshot.pid,
    {
      ...tax,
      id: randomUUID(),
      reference: "Subsequent fixture review",
      rate: 12,
    },
    tax.id,
  ]);
  const invoice = page.getByRole("dialog", {
    name: "Invoice record",
    exact: true,
  });
  await invoice.getByRole("link", { name: /Correct amount/ }).click();
  const state = async () =>
    (
      await context.request.get(
        base + "/api/sales/amount-corrections?visit=" + cart.id,
      )
    ).json();
  const before = await state();
  assert.equal(before.finance.adjustments.length, 0);
  const original = async () =>
    (
      await context.request.get(base + "/api/sales/visits?id=" + cart.id)
    ).json();
  const originalLines = (await original()).lines.map(
    ({ id, handed, returned, total }) => ({ id, handed, returned, total }),
  );
  const editor = page.getByRole("dialog", {
    name: "Correct amount",
    exact: true,
  });
  await expect(editor).toContainText("Original charge · ₹500");
  await editor.getByLabel("Corrected amount", { exact: true }).fill("450");
  await editor
    .getByLabel("Reason", { exact: true })
    .fill("Agreed price correction");
  await expect(editor).toContainText("Previous corrections₹0");
  await expect(editor).toContainText("Reduction₹50");
  assert.equal(
    JSON.parse(
      before.record.document.document.lines.find(
        (line) => line.id === service.id,
      ).tax_profile,
    ).id,
    tax.id,
  );
  await capture("2967:39677");
  await page
    .getByRole("button", { name: "Review correction", exact: true })
    .click();
  const review = page.getByRole("dialog", {
    name: "Review correction",
    exact: true,
  });
  await expect(review).toContainText("₹500");
  await expect(review).toContainText("₹450");
  await expect(review).toContainText("₹50");
  assert.equal((await state()).finance.adjustments.length, 0);
  await expect(
    review.getByRole("button", { name: "Confirm correction" }),
  ).toBeDisabled();
  await review
    .getByText("Credit-note eligibility review", { exact: true })
    .click();
  await review.getByRole("checkbox").check();
  await review.getByText("Credit-note eligibility review", { exact:true }).click();
  await expect(review.getByRole("button", {name:"Confirm correction"})).toBeEnabled();
  await capture("2967:39720");
  await review.getByRole("button", { name: "Confirm correction" }).click();
  await expect(page).toHaveURL(/adjustment=/);
  const after = await state();
  assert.equal(after.finance.adjustments.length, 1);
  const entry = after.finance.adjustments[0];
  assert.equal(entry.amount, 50);
  assert.equal(entry.reason, "Agreed price correction");
  assert.equal(entry.settlement, "Store credit");
  assert.equal(entry.snapshot.lines[0].lineId, service.id);
  assert.equal(entry.snapshot.lines[0].newPrice, 450);
  assert.equal(after.record.total, 2600);
  assert.equal(after.record.paid, 2600);
  assert.deepEqual(
    (await original()).lines.map(({ id, handed, returned, total }) => ({
      id,
      handed,
      returned,
      total,
    })),
    originalLines,
  );
  const account = await (
    await context.request.get(
      base +
        "/api/workspace/party-account?" +
        new URLSearchParams({
          entity: branch,
          party: customer,
          kind: "customer",
          offset: "0",
        }),
    )
  ).json();
  assert.equal(account.summary.spendableCredit, 50);
  const paper = page.locator(".sales-return-document article");
  await expect(paper).toContainText("Credit adjustment · " + entry.reference);
  await expect(paper).toContainText("Customer credit₹50");
  await expect(paper).toContainText(
    "Agreed price correction. No stock movement.",
  );
  await capture("2967:39767");
  const endpoint =
    base +
    "/api/sales/amount-corrections?" +
    new URLSearchParams({ visit: cart.id, document: entry.id, format: "pdf" });
  const pdf = await context.request.get(endpoint);
  assert(pdf.ok());
  assert.equal((await pdf.body()).subarray(0, 5).toString(), "%PDF-");
  assert.equal(
    (
      await context.request.get(endpoint.replace(entry.id, randomUUID()))
    ).status(),
    404,
  );
  await page
    .getByRole("button", { name: "Share adjustment", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Download PDF", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(
    invoice.getByRole("link", { name: new RegExp(entry.reference) }),
  ).toContainText("Alteration service · customer credit");
  await expect(invoice).toContainText("Outstanding₹0");
  await capture("2967:39126");
  await invoice
    .getByRole("link", { name: new RegExp(entry.reference) })
    .click();
  await expect(paper).toContainText("Customer credit₹50");
  console.log(
    "PASS genuine ₹500 to ₹450 service price correction, ₹50 customer credit and unchanged original garments.",
  );
}
